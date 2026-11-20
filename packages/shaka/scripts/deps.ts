import { argv } from 'bun'

import { invariant } from '@crutchcrew/invariant'

import { fetchShaka, latestUpstream } from './lib/fetch.ts'
import { entryNamespaces, indexSources } from './lib/sources.ts'
import { EXCLUDE } from './lib/variant.ts'

// Reports what the variant keeps of an upstream version's dependency graph, the latest by default
const version = argv[2] ?? (await latestUpstream())

const root = await fetchShaka(version)

const index = await indexSources(root)

const all = await entryNamespaces(root, [])

const entries = await entryNamespaces(root, EXCLUDE)

const seen = new Set<string>()

function visit(ns: string): void {
	const path = index.fileOf(ns)

	if (path === undefined || seen.has(path)) {
		return
	}

	seen.add(path)

	for (const r of index.requiresOf(path)) {
		visit(r)
	}
}

for (const ns of entries) {
	visit(ns)
}

const pulledExcluded = [...seen].filter((f) =>
	EXCLUDE.some((p) =>
		f.includes(
			`/${p
				.replace(/^shaka\./u, '')
				.split('.')
				.join('/')}`,
		),
	),
)

invariant.log(`shaka-player ${version}`)

invariant.log(`entry namespaces: ${entries.length} of ${all.length}`)

invariant.log(`excluded: ${all.filter((ns) => !entries.includes(ns)).join(', ')}`)

invariant.log(`files kept: ${seen.size} of ${index.files().length}`)

invariant.log(`excluded-looking files pulled in by requires: ${pulledExcluded.length}`)
