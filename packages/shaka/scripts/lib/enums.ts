import type {
	Directive,
	Expression,
	ObjectExpression,
	ObjectMethodProperty,
	ObjectProperty,
	Statement,
} from '@oxc-project/types'
import * as v from 'valibot'

import {
	assignmentCount,
	escapeRegExp,
	isWritten,
	memberPath,
	parse,
	propertyName,
	rewrite,
	withoutComments,
} from './ast.ts'

/* Closure inlines `@enum` values: they are constants by contract, so `shaka.util.Error.Code.HTTP_ERROR`
 * compiles to `1021`. Rolldown can't, since to it they are properties of a mutable object. This
 * does the same for full-path reads of enums whose values are all literals and that no source
 * writes to. The enum objects stay, so `shaka.util.Error.Code` is still there for the app. */

/** Enum path, then key, then the value's source text. */
export type Enums = Map<string, Map<string, string>>

const NUMBER = v.number()

const STRING_OR_BOOLEAN = v.union([v.string(), v.boolean()])

/** Source text of a primitive literal, `-1` included, otherwise ''. */
function literalSource(node: Expression, code: string): string {
	const text = code.slice(node.start, node.end)

	if (node.type === 'Literal') {
		if (v.is(NUMBER, node.value)) {
			return `(${text})`
		}

		return v.is(STRING_OR_BOOLEAN, node.value) ? text : ''
	}

	if (node.type === 'UnaryExpression' && node.operator === '-') {
		const { argument } = node

		return argument.type === 'Literal' && v.is(NUMBER, argument.value) ? `(${text})` : ''
	}

	return ''
}

/** `a` in `{ a: 1 }` and `{ 'a': 1 }`; '' for a computed key. */
function keyName(property: ObjectProperty | ObjectMethodProperty): string {
	const { key } = property

	if (property.computed) {
		return ''
	}

	if (key.type === 'Identifier') {
		return key.name
	}

	return key.type === 'Literal' ? String(key.value) : ''
}

/** Key to value source for an object literal of primitive literals, otherwise null. */
function literalValues(object: ObjectExpression, code: string): Map<string, string> | null {
	const values = new Map<string, string>()

	for (const property of object.properties) {
		if (property.type !== 'Property' || property.kind !== 'init') {
			return null
		}

		const name = keyName(property)
		const literal = literalSource(property.value, code)

		if (name === '' || literal === '') {
			return null
		}

		values.set(name, literal)
	}

	return values
}

const DOC_BEFORE = /\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*$/u

function enumDefinition(
	statement: Directive | Statement,
	code: string,
): [string, Map<string, string>] | null {
	if (statement.type !== 'ExpressionStatement') {
		return null
	}

	const { expression } = statement

	if (expression.type !== 'AssignmentExpression' || expression.operator !== '=') {
		return null
	}

	const { left, right } = expression
	const path = memberPath(left)
	const doc = DOC_BEFORE.exec(code.slice(Math.max(0, statement.start - 2000), statement.start))

	if (!path.startsWith('shaka.') || right.type !== 'ObjectExpression') {
		return null
	}

	if (doc === null || !doc[0].includes('@enum')) {
		return null
	}

	const values = literalValues(right, code)

	return values === null ? null : [path, values]
}

/** `@enum`s of literals that no file writes to after defining them. */
export function collectEnums(sources: readonly string[]): Enums {
	const enums: Enums = new Map()

	for (const code of sources) {
		const { body } = parse(code)

		for (const statement of body) {
			const found = enumDefinition(statement, code)

			if (found) {
				enums.set(...found)
			}
		}
	}

	const all = withoutComments(sources.join('\n'))

	for (const path of enums.keys()) {
		const p = escapeRegExp(path)

		const writes = new RegExp(
			String.raw`${p}(?:\.[\w$]+|\[[^\]]*\])\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?!=)|(?:\+\+|--|delete\s+)${p}\b|${p}(?:\.[\w$]+|\[[^\]]*\])\s*(?:\+\+|--)`,
			'u',
		)

		if (writes.test(all) || assignmentCount(all, path) !== 1) {
			enums.delete(path)
		}
	}

	return enums
}

/** Replaces reads of `<enum path>.<key>` with the key's literal value. */
export function inlineEnums(code: string, enums: Enums): string {
	if (enums.size === 0) {
		return code
	}

	return rewrite(code, (node, parent) => {
		if (node.type !== 'MemberExpression' || isWritten(node, parent)) {
			return null
		}

		const values = enums.get(memberPath(node.object)) ?? new Map<string, string>()

		return values.get(propertyName(node)) ?? null
	})
}
