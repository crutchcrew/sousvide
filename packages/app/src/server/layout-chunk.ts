import { basename, join } from 'node:path'

import type { ViteUserConfig } from 'astro'

/** The islands every page has, from `layouts/layout.astro` and its header. */
const LAYOUT_ISLANDS = [
	'../components/video-card-menu.svelte',
	'../components/user-menu.svelte',
	'../../../ui/src/components/toast/index.ts',
].map((path) => join(import.meta.dirname, path))

type Plugin = Extract<NonNullable<ViteUserConfig['plugins']>[number], { name: string }>

interface ModuleGraph {
	getModuleInfo: (id: string) => { importedIds: readonly string[] } | null
}

interface ChunkGroup {
	/** The chunk a module goes to; null leaves it to other groups. */
	name: (id: string, graph: ModuleGraph) => string | null
	priority: number
}

/** Ids of the modules `roots` import, directly or not. Dynamic imports load on demand, so they don't count. */
export function importedBy(roots: readonly string[], graph: ModuleGraph): Set<string> {
	const found = new Set<string>()
	const queue = [...roots]

	for (const id of queue) {
		for (const imported of graph.getModuleInfo(id)?.importedIds ?? []) {
			if (!found.has(imported)) {
				found.add(imported)
				queue.push(imported)
			}
		}
	}

	return found
}

/**
 * Chunk groups that put what the layout's islands import into one file, `layout`: every page loads that
 * code, and would otherwise ask for it in some thirty files. The rest is split as the bundler sees fit.
 */
export function layoutChunkGroups(): ChunkGroup[] {
	let modules: Set<string> | null = null

	function isShared(id: string, graph: ModuleGraph): boolean {
		modules ??= importedBy(LAYOUT_ISLANDS, graph)

		return modules.has(id)
	}

	return [
		{
			/* A group takes the imports of its modules along. Styles go first and stay apart, as pages already link them one by one. */
			name: (id, graph) =>
				id.endsWith('.css') && isShared(id, graph)
					? basename(id.split('?')[0] ?? id, '.svelte')
					: null,
			priority: 2,
		},
		{
			name: (id, graph) => (isShared(id, graph) ? 'layout' : null),
			priority: 1,
		},
	]
}

interface OutputFile {
	type: string
	/** Only chunks have code. */
	code?: string
}

/**
 * Drops imports of chunks without code. The styles of a component no page uses in the browser leave one
 * behind, and the browser would wait a round trip for it before it runs the importing script.
 */
export function withoutEmptyImports(
	code: string,
	bundle: Readonly<Record<string, OutputFile>>,
): string {
	return code.replaceAll(/import"\.\/(?<name>[^"]+)";/gu, (statement, name: string) => {
		const imported = Object.entries(bundle).find(([file]) => basename(file) === name)?.[1]

		return imported?.code?.trim() === '' ? '' : statement
	})
}

export function skipEmptyChunks(): Plugin {
	return {
		name: 'skip-empty-chunks',
		enforce: 'post',
		applyToEnvironment: ({ name }) => name === 'client',
		generateBundle(_options, bundle) {
			for (const file of Object.values(bundle)) {
				if (file.type === 'chunk') {
					file.code = withoutEmptyImports(file.code, bundle)
				}
			}
		},
	}
}
