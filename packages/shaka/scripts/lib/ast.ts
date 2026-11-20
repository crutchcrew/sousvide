import type { MemberExpression, Node, Program } from '@oxc-project/types'
import { parseAst } from 'rolldown/parseAst'
import * as v from 'valibot'

/** An ESTree node from Rolldown's parser; offsets are UTF-16, like JS string indices. */
export type AstNode = Node

export function parse(code: string): Program {
	return parseAst(code)
}

// Every node has a string `type`; a node's other object values (a regex's `{ pattern, flags }`) don't
const NODE = v.looseObject({ type: v.string() })

const STRING = v.string()

export function isNode(value: unknown): value is AstNode {
	return v.is(NODE, value)
}

export function children(node: AstNode): AstNode[] {
	const out: AstNode[] = []
	const values: unknown[] = Object.values(node)

	for (const value of values) {
		if (Array.isArray(value)) {
			const items: unknown[] = value
			out.push(...items.filter((item) => isNode(item)))
		} else if (isNode(value)) {
			out.push(value)
		}
	}

	return out
}

/** The property a member expression reads: `b` in `a.b` and `a['b']`, otherwise ''. */
export function propertyName(node: MemberExpression): string {
	const { property } = node

	if (!node.computed && property.type === 'Identifier') {
		return property.name
	}

	if (node.computed && property.type === 'Literal' && v.is(STRING, property.value)) {
		return property.value
	}

	return ''
}

/** `shaka.a.B` for a chain of plain property reads on an identifier, otherwise ''. */
export function memberPath(node: AstNode): string {
	if (node.type === 'Identifier') {
		return node.name
	}

	if (node.type !== 'MemberExpression') {
		return ''
	}

	const object = memberPath(node.object)
	const key = propertyName(node)

	return object === '' || key === '' ? '' : `${object}.${key}`
}

/** `node` is what `parent` assigns to, increments or deletes, rather than reads. */
export function isWritten(node: AstNode, parent: AstNode | null): boolean {
	return (
		parent !== null &&
		((parent.type === 'AssignmentExpression' && parent.left === node) ||
			parent.type === 'UpdateExpression' ||
			(parent.type === 'UnaryExpression' && parent.operator === 'delete'))
	)
}

/** Calls `replace` top-down; a node it returns text for is replaced and not descended into. */
export function rewrite(
	code: string,
	replace: (node: AstNode, parent: AstNode | null) => string | null,
): string {
	const edits: [number, number, string][] = []

	function visit(node: AstNode, parent: AstNode | null): void {
		const text = replace(node, parent)

		if (text !== null) {
			edits.push([node.start, node.end, text])

			return
		}

		for (const child of children(node)) {
			visit(child, node)
		}
	}

	visit(parse(code), null)
	let out = code

	for (const [start, end, text] of edits.toSorted((a, b) => b[0] - a[0])) {
		out = out.slice(0, start) + text + out.slice(end)
	}

	return out
}

const COMMENT = /\/\*[\s\S]*?\*\/|\/\/.*$/gmu

/** Source without comments, where JSDoc's `{shaka.a.B=}` (an optional B) would look like a write. */
export function withoutComments(code: string): string {
	return code.replaceAll(COMMENT, '')
}

export function escapeRegExp(s: string): string {
	return s.replaceAll('.', String.raw`\.`).replaceAll('$', String.raw`\$`)
}

/** How many times `path = ...` appears in `code` (without comments). */
export function assignmentCount(code: string, path: string): number {
	const re = new RegExp(String.raw`(?<![\w$.])${escapeRegExp(path)}\s*=(?!=)`, 'gu')

	return (code.match(re) ?? []).length
}
