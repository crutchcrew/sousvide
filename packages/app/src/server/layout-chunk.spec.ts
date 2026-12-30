import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'

import { importedBy, layoutChunkGroups, withoutEmptyImports } from './layout-chunk'

const ISLAND = join(import.meta.dirname, '../components/user-menu.svelte')

function graphOf(imports: Record<string, string[]>) {
	return {
		getModuleInfo: (id: string) => (id in imports ? { importedIds: imports[id] ?? [] } : null),
	}
}

describe('the layout chunk', () => {
	it('follows imports of imports, once each, through a cycle', () => {
		const graph = graphOf({ root: ['a', 'b'], a: ['c'], b: ['a'], c: ['a'], other: ['d'] })

		expect([...importedBy(['root'], graph)].toSorted()).toEqual(['a', 'b', 'c'])
	})

	it('takes the scripts the islands import, keeps their styles apart, and leaves the rest alone', () => {
		const style = '/ui/menu-item.svelte?svelte&type=style&lang.css'
		const graph = graphOf({ [ISLAND]: ['/ui/menu-item.svelte'], '/ui/menu-item.svelte': [style] })

		// The bundler gives a module to the group with the highest priority that names it.
		const groups = layoutChunkGroups().toSorted((a, b) => b.priority - a.priority)

		function chunkOf(id: string): string | null {
			return groups.map(({ name }) => name(id, graph)).find((name) => name !== null) ?? null
		}

		expect({
			script: chunkOf('/ui/menu-item.svelte'),
			style: chunkOf(style),
			island: chunkOf(ISLAND),
			other: chunkOf('/player/engine.ts'),
		}).toEqual({ script: 'layout', style: 'menu-item', island: null, other: null })
	})

	it('drops imports of empty chunks only', () => {
		const bundle = {
			'_astro/empty.1a.js': { type: 'chunk', code: '\n' },
			'_astro/full.2b.js': { type: 'chunk', code: 'run()' },
			'_astro/style.3c.css': { type: 'asset' },
		}

		expect(
			withoutEmptyImports(
				'import"./empty.1a.js";import"./full.2b.js";import"./missing.4d.js";import{a}from"./empty.1a.js";',
				bundle,
			),
		).toBe('import"./full.2b.js";import"./missing.4d.js";import{a}from"./empty.1a.js";')
	})
})
