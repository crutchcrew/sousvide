import { file } from 'bun'
import { join } from 'node:path'

import { indexSources, keptFiles, providesOf, type SourceIndex } from './sources.ts'

const STUB_DIR = join(import.meta.dir, '..', '..', 'stubs')

export function stubPaths(stubs: Record<string, string>): string[] {
	return Object.values(stubs).map((name) => join(STUB_DIR, name))
}

// A method at class-body depth: two spaces upstream, a tab in our formatted stubs
const METHOD =
	/^(?: {2}|\t)(?<isStatic>static\s+)?(?:async\s+)?(?<name>[A-Za-z$][\w$]*)\s*\([^)]*\)\s*\{/gmu

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return'])

const THROWING_CONSTRUCTOR = /\bconstructor\s*\([^)]*\)\s*\{\s*throw\b/u

interface ClassMembers {
	statics: Set<string>
	methods: Set<string>
	/** The constructor throws: the stub stands in for a class nothing here should build. */
	unconstructible: boolean
}

function classMembers(code: string, namespace: string): ClassMembers {
	const start = code.indexOf(`\n${namespace} = class`)
	const body = start === -1 ? '' : code.slice(start, code.indexOf('\n};', start))
	const statics = new Set<string>()
	const methods = new Set<string>()

	for (const { groups: { name = 'constructor', isStatic = '' } = {} } of body.matchAll(METHOD)) {
		if (!KEYWORDS.has(name) && name !== 'constructor') {
			const target = isStatic === '' ? methods : statics
			target.add(name)
		}
	}

	// Static members assigned after the class body: `ns.member = ...`
	const escaped = namespace.replaceAll('.', String.raw`\.`)
	const assigned = new RegExp(String.raw`^${escaped}\.(?<name>[\w$]+)\s*=`, 'gmu')

	for (const { groups: { name = '' } = {} } of code.matchAll(assigned)) {
		statics.add(name)
	}

	return { statics, methods, unconstructible: THROWING_CONSTRUCTOR.test(body) }
}

/** Members of `namespace` that kept files name, e.g. `shouldUse` for `ns.shouldUse(...)`. */
function usedMembers(index: SourceIndex, kept: Set<string>, namespace: string): Set<string> {
	const used = new Set<string>()

	for (const path of kept) {
		for (const ref of index.referencesOf(path)) {
			if (ref.startsWith(`${namespace}.`)) {
				used.add(ref.slice(namespace.length + 1).split('.')[0] ?? '')
			}
		}
	}

	return used
}

interface StubCheck {
	shakaRoot: string
	/** The index with the stubs in place. */
	index: SourceIndex
	stubs: Record<string, string>
	/** Entry namespaces of every output. */
	namespaces: readonly string[]
}

/**
 * Fails when a stub has fallen behind upstream: it must provide every namespace of the file it
 * replaces, define every member of it that kept code names (`ns.member`), and, unless it can't be
 * built, have every public method the upstream class has.
 */
export async function checkStubs({
	shakaRoot,
	index,
	stubs,
	namespaces,
}: StubCheck): Promise<void> {
	const upstream = await indexSources(shakaRoot)
	const kept = keptFiles(index, namespaces)
	const problems: string[] = []
	const entries: { namespace: string; name: string; original: string }[] = []

	for (const [namespace, name] of Object.entries(stubs)) {
		const original = upstream.fileOf(namespace)

		if (original === undefined) {
			problems.push(`${name}: upstream no longer provides ${namespace}; drop the stub`)
		} else {
			entries.push({ namespace, name, original })
		}
	}

	const codes = await Promise.all(
		entries.map(async ({ name, original }) =>
			Promise.all([file(join(STUB_DIR, name)).text(), file(original).text()]),
		),
	)

	entries.forEach(({ namespace, name }, i) => {
		const [stubCode = '', originalCode = ''] = codes[i] ?? []

		for (const ns of providesOf(originalCode)) {
			if (!providesOf(stubCode).includes(ns)) {
				problems.push(`${name}: does not provide ${ns}`)
			}
		}

		const stub = classMembers(stubCode, namespace)

		for (const member of usedMembers(index, kept, namespace)) {
			if (!stub.statics.has(member)) {
				problems.push(`${name}: kept code uses ${namespace}.${member}`)
			}
		}

		if (!stub.unconstructible) {
			for (const method of classMembers(originalCode, namespace).methods) {
				if (!method.endsWith('_') && !stub.methods.has(method)) {
					problems.push(`${name}: missing ${namespace}#${method}()`)
				}
			}
		}
	})

	if (problems.length > 0) {
		throw new Error(`stubs/ is out of date with upstream:\n  ${problems.join('\n  ')}`)
	}
}
