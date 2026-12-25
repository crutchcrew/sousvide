import { type BlocklistMetadata, BLOCKLIST_KEY, type ListStore } from './blocklist'

interface StoredList {
	value: string
	metadata: BlocklistMetadata
}

interface MemoryStore {
	store: ListStore
	entries: Map<string, StoredList>
}

/** A store in memory, holding `'stored'` as the list when given its metadata. */
export function memoryStore(metadata?: BlocklistMetadata): MemoryStore {
	const entries = new Map<string, StoredList>()

	if (metadata !== undefined) {
		entries.set(BLOCKLIST_KEY, { value: 'stored', metadata })
	}

	const store: ListStore = {
		getWithMetadata: async (key) => {
			const entry = await Promise.resolve(entries.get(key))

			return {
				value: entry === undefined ? null : new Response(entry.value).body,
				metadata: entry?.metadata ?? null,
			}
		},
		put: async (key, value, options) => {
			await Promise.resolve()
			entries.set(key, { value, metadata: options.metadata })
		},
	}

	return { store, entries }
}

interface UpstreamList {
	ids: string[]
	text: string
}

/** An upstream file of `count` channels under a comment header. */
export function upstreamList(count: number): UpstreamList {
	const ids = Array.from({ length: count }, (_, index) => `UC${`${index}`.padStart(22, '0')}`)

	return {
		ids,
		text: ['! Title: AISList', '! - UCxxxxxxxxxxxxxxxxxxxxxx', '!', ...ids].join('\r\n'),
	}
}
