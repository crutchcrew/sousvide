import type { ExpressionStatement, Program } from '@oxc-project/types'

import {
	assignmentCount,
	children,
	isWritten,
	memberPath,
	parse,
	withoutComments,
	type AstNode,
} from './ast.ts'
import type { SourceIndex } from './sources.ts'

/* Closure collapses `shaka.util.Error` into a plain variable; here every use is a property chain off
 * the shared `shaka` object, which the minifier can't shorten. So each namespace also gets a binding,
 * `export var $shaka$util$Error = shaka.util.Error`, declared right after the top-level statement
 * that defines it, and reads go through the binding where it is certainly set:
 * - in another file, when that file goog.requires the namespace. Upstream's strict deps make every
 *   runtime use of another file's namespace a goog.require, and requires can't be cyclic, so the
 *   provider has run first.
 * - in its own file, after the defining statement, or inside a function within it (a class's
 *   methods), which only runs later.
 * Only namespaces assigned exactly once qualify, so a binding never goes stale. The `shaka` object
 * keeps every namespace for code outside the bundle. */

/** `shaka.util.Error` is `$shaka$util$Error`, a name no Shaka source uses. */
export function binding(namespace: string): string {
	return `$${namespace.replaceAll('.', '$')}`
}

/** Namespaces assigned exactly once, so a binding taken after that assignment never goes stale. */
export function collapsibleNamespaces(index: SourceIndex, sources: readonly string[]): Set<string> {
	const all = withoutComments(sources.join('\n'))
	const namespaces = new Set<string>()

	for (const path of index.files()) {
		for (const ns of index.namespacesOf(path)) {
			if (assignmentCount(all, ns) === 1) {
				namespaces.add(ns)
			}
		}
	}

	return namespaces
}

const FUNCTIONS = new Set(['FunctionExpression', 'FunctionDeclaration', 'ArrowFunctionExpression'])

/** Top-level `ns = ...;` statements of the file, by namespace. */
function definitions(program: Program, own: ReadonlySet<string>): Map<string, ExpressionStatement> {
	const found = new Map<string, ExpressionStatement>()

	for (const statement of program.body) {
		if (statement.type !== 'ExpressionStatement') {
			continue
		}

		const { expression } = statement

		if (expression.type === 'AssignmentExpression') {
			const ns = memberPath(expression.left)

			if (own.has(ns) && expression.operator === '=') {
				found.set(ns, statement)
			}
		}
	}

	return found
}

export interface Collapsed {
	code: string
	/** Bindings of other files' namespaces the code now reads, by namespace. */
	imported: Set<string>
}

/**
 * Reads of `required` (other files' namespaces) and `own` (this file's) through their bindings,
 * with `own`'s bindings declared and exported after their definitions.
 */
export function collapseReads(
	code: string,
	required: ReadonlySet<string>,
	own: ReadonlySet<string>,
): Collapsed {
	const imported = new Set<string>()

	if (required.size === 0 && own.size === 0) {
		return { code, imported }
	}

	const program = parse(code)
	const defined = definitions(program, own)
	const edits: [number, number, string][] = []

	for (const ns of own) {
		// Defined somewhere other than top level: export it at the end, where it is set
		const statement = defined.get(ns)
		const at = statement ? statement.end : code.length
		edits.push([at, at, `\nexport var ${binding(ns)} = ${ns};`])
	}

	function readable(ns: string, node: AstNode, inFunction: boolean): boolean {
		if (required.has(ns)) {
			imported.add(ns)

			return true
		}

		const statement = defined.get(ns)

		if (!statement) {
			return false
		}

		return node.start >= statement.end || (inFunction && node.start >= statement.start)
	}

	function visit(node: AstNode, parent: AstNode | null, inFunction: boolean): void {
		if (node.type === 'MemberExpression' && !isWritten(node, parent)) {
			const ns = memberPath(node)

			if ((required.has(ns) || defined.has(ns)) && readable(ns, node, inFunction)) {
				edits.push([node.start, node.end, binding(ns)])

				return
			}
		}

		const nested = inFunction || FUNCTIONS.has(node.type)

		for (const child of children(node)) {
			visit(child, node, nested)
		}
	}

	visit(program, null, false)
	let out = code

	for (const [start, end, text] of edits.toSorted((a, b) => b[0] - a[0] || b[1] - a[1])) {
		out = out.slice(0, start) + text + out.slice(end)
	}

	return { code: out, imported }
}
