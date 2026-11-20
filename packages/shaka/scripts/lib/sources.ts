import { file, Glob } from 'bun'
import { join } from 'node:path'

export interface SourceIndex {
	/** Undefined for shimmed namespaces such as `goog.asserts`. */
	fileOf: (namespace: string) => string | undefined
	requiresOf: (path: string) => readonly string[]
	/** `shaka.*` names the file's code (not its comments or goog calls) mentions. */
	referencesOf: (path: string) => readonly string[]
	/** Namespaces the file goog.provides. */
	namespacesOf: (path: string) => readonly string[]
	files: () => readonly string[]
}

const PROVIDE = /^\s*goog\.provide\(\s*['"](?<namespace>[^'"]+)['"]\s*\)/gmu

const REQUIRE = /^\s*goog\.require\(\s*['"](?<namespace>[^'"]+)['"]\s*\)/gmu

const GOOG_CALL = /^\s*goog\.(?:provide|require|requireType)\(.*$/gmu

// Dropping too much here (`//` inside a string) only hides references, it never invents one
const COMMENT = /\/\*[\s\S]*?\*\/|\/\/.*$/gmu

const REFERENCE = /(?<![\w$.])shaka(?:\.[A-Za-z_$][\w$]*)+/gu

async function* walk(dir: string): AsyncGenerator<string> {
	for await (const p of new Glob('**/*.js').scan({ cwd: dir, absolute: true })) {
		yield p
	}
}

function matches(re: RegExp, code: string): string[] {
	return Array.from(code.matchAll(re), ({ groups: { namespace = '' } = {} }) => namespace)
}

export function providesOf(code: string): string[] {
	return matches(PROVIDE, code)
}

/** `replacements` are files (stubs) that take over the namespaces they provide from upstream's. */
export async function indexSources(
	shakaRoot: string,
	replacements: readonly string[] = [],
): Promise<SourceIndex> {
	const provided = new Map<string, string>()
	const required = new Map<string, readonly string[]>()
	const referenced = new Map<string, readonly string[]>()
	const provides = new Map<string, readonly string[]>()

	function add(path: string, code: string): void {
		provides.set(path, providesOf(code))

		for (const ns of providesOf(code)) {
			provided.set(ns, path)
		}

		required.set(path, matches(REQUIRE, code))
		const body = code.replaceAll(GOOG_CALL, '').replaceAll(COMMENT, '')
		const names = Array.from(body.matchAll(REFERENCE), (m) => m[0])
		referenced.set(path, [...new Set(names)])
	}

	const dirs = ['lib', 'third_party'].map(async (dir) =>
		Array.fromAsync(walk(join(shakaRoot, dir))),
	)

	const upstream = await Promise.all(dirs)
	const paths = [...upstream.flat(), ...replacements]
	// Read concurrently, index in order: replacements come last so they win
	const codes = await Promise.all(paths.map(async (path) => file(path).text()))
	paths.forEach((path, i) => {
		add(path, codes[i] ?? '')
	})
	// An upstream file no namespace points at any more is out of the build
	const providers = new Set(provided.values())

	for (const path of required.keys()) {
		if (!providers.has(path)) {
			required.delete(path)
		}
	}

	return {
		fileOf: (ns) => provided.get(ns),
		requiresOf: (path) => required.get(path) ?? [],
		referencesOf: (path) => referenced.get(path) ?? [],
		namespacesOf: (path) => provides.get(path) ?? [],
		files: () => [...required.keys()],
	}
}

export function isExcluded(namespace: string, exclude: readonly string[]): boolean {
	return exclude.some((p) => namespace === p || namespace.startsWith(`${p}.`))
}

/** Files the namespaces pull in through `goog.require`. */
export function keptFiles(index: SourceIndex, namespaces: readonly string[]): Set<string> {
	const kept = new Set<string>()

	function visit(ns: string): void {
		const path = index.fileOf(ns)

		if (path === undefined || kept.has(path)) {
			return
		}

		kept.add(path)

		for (const r of index.requiresOf(path)) {
			visit(r)
		}
	}

	for (const ns of namespaces) {
		visit(ns)
	}

	return kept
}

/** Where `name` is defined: `shaka.util.Error.Code.X` lives in `shaka.util.Error`'s file. */
function providerOf(index: SourceIndex, name: string): { namespace: string; path: string } | null {
	const parts = name.split('.')

	for (let n = parts.length; n > 1; n -= 1) {
		const namespace = parts.slice(0, n).join('.')
		const path = index.fileOf(namespace)

		if (path !== undefined) {
			return { namespace, path }
		}
	}

	return null
}

/**
 * Namespaces that kept files mention but no kept file provides, each with the files mentioning it.
 * Upstream's strict deps make every use a `goog.require`, so this stays empty unless an excluded
 * namespace is reached some other way, which would be `undefined` at runtime.
 */
export function danglingReferences(
	index: SourceIndex,
	namespaces: readonly string[],
): Map<string, string[]> {
	const kept = keptFiles(index, namespaces)
	const dangling = new Map<string, string[]>()

	for (const path of kept) {
		for (const name of index.referencesOf(path)) {
			const provider = providerOf(index, name)

			if (provider && !kept.has(provider.path)) {
				dangling.set(provider.namespace, [...(dangling.get(provider.namespace) ?? []), path])
			}
		}
	}

	return dangling
}

export async function entryNamespaces(
	shakaRoot: string,
	exclude: readonly string[],
	entryFile = 'shaka-player.uncompiled.js',
): Promise<string[]> {
	const code = await file(join(shakaRoot, entryFile)).text()

	return matches(REQUIRE, code).filter((ns) => !isExcluded(ns, exclude))
}
