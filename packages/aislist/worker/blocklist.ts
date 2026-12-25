import { CHANNEL_ID_PATTERN, MIN_CHANNELS } from '../src/constants'

export const UPSTREAM_URL =
	'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist_channelids.txt'

/** Names the shape of the JSON too: a change that breaks its readers gets a new key and path. */
export const BLOCKLIST_KEY = 'v1/blocklist.json'

/*
 * The largest share of the list one refresh may drop. Upstream's own swings stay under 4%, so a
 * bigger one looks like a broken file, and the stored list stays until someone has looked.
 */
const MAX_SHRINK = 0.1

const FETCH_TIMEOUT_MS = 30_000

/** Kept next to the stored JSON, so a refresh or a 304 never has to parse it. */
export interface BlocklistMetadata {
	/** Upstream's ETag. The JSON changes only when the upstream file does, so it is the JSON's ETag as well. */
	etag: string | null
	count: number
}

/** The part of a Workers KV namespace the worker uses. */
export interface ListStore {
	getWithMetadata: (
		key: string,
		type: 'stream',
	) => Promise<{ value: ReadableStream | null; metadata: BlocklistMetadata | null }>
	put: (key: string, value: string, options: { metadata: BlocklistMetadata }) => Promise<void>
}

export interface Blocklist {
	name: string
	homepage: string
	source: string
	license: string
	/** When this version of the list was fetched. */
	updatedAt: string
	count: number
	channelIds: string[]
}

export type Refresh = { changed: false } | { changed: true; count: number; previous: number | null }

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/**
 * Brings the stored list up to date with upstream. Throws, and leaves the stored list as it is, when
 * upstream can't be fetched or its list is implausibly short.
 */
export async function refreshBlocklist(
	store: ListStore,
	{ fetch: fetchList = fetch, now = new Date() }: { fetch?: Fetch; now?: Date } = {},
): Promise<Refresh> {
	const { value, metadata } = await store.getWithMetadata(BLOCKLIST_KEY, 'stream')

	await value?.cancel()

	const headers = new Headers({ 'user-agent': 'sousvide-aislist' })

	if (metadata !== null && metadata.etag !== null) {
		headers.set('if-none-match', metadata.etag)
	}

	const response = await fetchList(UPSTREAM_URL, {
		headers,
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	})

	if (response.status === 304) {
		return { changed: false }
	}

	if (!response.ok) {
		throw new Error(`AiSList answered ${response.status}`)
	}

	const text = await response.text()
	const channelIds = text.match(new RegExp(CHANNEL_ID_PATTERN.source, 'gmu')) ?? []
	const count = channelIds.length
	const previous = metadata?.count ?? null

	if (count < Math.max(MIN_CHANNELS, (previous ?? 0) * (1 - MAX_SHRINK))) {
		throw new Error(
			`AiSList of ${count} channels is too short, the stored one has ${previous ?? 0}`,
		)
	}

	const blocklist: Blocklist = {
		name: 'AiSList',
		homepage: 'https://aisloplist.com',
		source: 'https://github.com/Override92/AiSList',
		license: 'CC BY-NC 4.0',
		updatedAt: now.toISOString(),
		count,
		channelIds,
	}

	const next: BlocklistMetadata = { etag: response.headers.get('etag'), count }

	await store.put(BLOCKLIST_KEY, JSON.stringify(blocklist), { metadata: next })

	return { changed: true, count, previous }
}
