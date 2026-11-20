import { join } from 'node:path'

import type { Plugin } from 'rolldown'

import { escapeRegExp } from './ast.ts'
import { binding, collapseReads } from './collapse.ts'
import { inlineEnums, type Enums } from './enums.ts'
import type { SourceIndex } from './sources.ts'

const SHIM = join(import.meta.dir, 'goog-shim.ts')

const CLOSURE_CALL = /goog\.(?:provide|require|requireType)\(\s*['"](?<root>[A-Za-z_$][\w$]*)/gu

// `shaka.log` methods by level; those above `shaka.log.MAX_LOG_LEVEL` are empty functions
const LOG_LEVELS = { error: 1, warning: 2, info: 3, debug: 4, v1: 5, v2: 6 } as const

/* Rolldown's `define` skips `shaka.x.y` (a member of an imported binding), so values are inlined
 * here: `constants` replace every read so dead branches fall away, `defines` replace only the
 * `goog.define()` call and keep the property. */
interface GoogOptions {
	index: SourceIndex
	constants: Readonly<Record<string, string>>
	defines?: Readonly<Record<string, string>>
	enums?: Enums
	collapsible?: ReadonlySet<string>
}

export function googPlugin({
	index,
	constants,
	defines = {},
	enums = new Map(),
	collapsible = new Set(),
}: GoogOptions): Plugin {
	const files = new Set(index.files())
	const maxLogLevel = Number(constants['shaka.log.MAX_LOG_LEVEL'] ?? Infinity)

	const silentLogs = Object.entries(LOG_LEVELS)
		.filter(([, level]) => level > maxLogLevel)
		.map(([name]) => name)

	// With none silent this is `shaka.log.(?:)(`, which never matches
	const silentLogCall = new RegExp(`shaka\\.log\\.(?:${silentLogs.join('|')})\\(`, 'gu')

	const declarations = Object.keys(constants).map(
		(name) => new RegExp(`${escapeRegExp(name)}\\s*=\\s*goog\\.define\\([^;]*?\\)\\s*;`, 'gu'),
	)

	const reads = Object.entries(constants).map(
		([name, value]) =>
			[new RegExp(`(?<![\\w$.])${escapeRegExp(name)}(?![\\w$])`, 'gu'), value] as const,
	)

	const calls = Object.entries(defines).map(
		([name, value]) =>
			[
				new RegExp(
					`goog\\.define\\(\\s*['"]${escapeRegExp(name)}['"]\\s*,[^;]*?\\)(?=\\s*;)`,
					'gu',
				),
				value,
			] as const,
	)

	return {
		name: 'goog',
		resolveId(source) {
			return source === 'goog-shim' ? SHIM : null
		},
		transform(code, id) {
			if (!files.has(id)) {
				return null
			}

			const imports = new Set<string>()
			// Namespaces required from other files, read through their bindings
			const required = new Set<string>()

			for (const ns of index.requiresOf(id)) {
				const file = index.fileOf(ns)

				if (file !== undefined && file !== id) {
					imports.add(file)

					if (collapsible.has(ns)) {
						required.add(ns)
					}
				}
			}

			let body = code

			for (const re of declarations) {
				body = body.replace(re, '')
			}

			for (const [re, value] of reads) {
				body = body.replace(re, value)
			}

			for (const [re, value] of calls) {
				body = body.replace(re, value)
			}

			// Asserts are no-ops in this build; let the minifier drop them
			body = body.replaceAll('goog.asserts.assert(', '/* @__PURE__ */ goog.asserts.assert(')
			// Closure drops calls to these empty functions, message strings and all
			body = body.replaceAll(silentLogCall, '/* @__PURE__ */ $&')
			body = inlineEnums(body, enums)
			const own = new Set(index.namespacesOf(id).filter((ns) => collapsible.has(ns)))
			const collapsed = collapseReads(body, required, own)
			body = collapsed.code

			const extraRoots = new Set<string>()

			for (const { groups: { root = '' } = {} } of code.matchAll(CLOSURE_CALL)) {
				if (root !== 'shaka' && root !== 'goog') {
					extraRoots.add(root)
				}
			}

			const head = [
				`import { goog, shaka, root as __root } from ${JSON.stringify(SHIM)};`,
				...[...extraRoots].map((r) => `const ${r} = __root(${JSON.stringify(r)});`),
				...[...imports].map((f) => {
					const names = [...collapsed.imported].flatMap((ns) =>
						index.fileOf(ns) === f ? [binding(ns)] : [],
					)

					const from = JSON.stringify(f)

					return names.length > 0
						? `import { ${names.join(', ')} } from ${from};`
						: `import ${from};`
				}),
			]

			return { code: `${head.join('\n')}\n${body}`, map: null }
		},
	}
}
