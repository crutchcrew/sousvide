import { CHANNEL_ID_PATTERN, MIN_CHANNELS } from '../src/constants'

export const UPSTREAM_URL =
	'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist_channelids.txt'

/** The path the bucket's domain serves the list at. A change that breaks its readers gets a new one. */
export const BLOCKLIST_KEY = 'v1/blocklist.json'

/*
 * The largest share of the list one refresh may drop. Upstream's own swings stay under 4%, so a
 * bigger one looks like a broken file, and the stored list stays until someone has looked.
 */
const MAX_SHRINK = 0.1

const FETCH_TIMEOUT_MS = 30_000

/** Kept on the stored object, so a refresh never has to read the list back. R2 metadata holds only strings. */
export interface BlocklistMetadata extends Record<string, string> {
	count: string
	/** The upstream file's ETag, empty when it had none. */
	upstreamEtag: string
}

interface PutOptions {
	httpMetadata: { contentType: string; cacheControl: string }
	customMetadata: BlocklistMetadata
}

/** The part of an R2 bucket the worker uses. */
export interface ListBucket {
	head: (key: string) => Promise<{ customMetadata?: Partial<BlocklistMetadata> } | null>
	put: (key: string, value: string, options: PutOptions) => Promise<void>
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
	bucket: ListBucket,
	{ fetch: fetchList = fetch, now = new Date() }: { fetch?: Fetch; now?: Date } = {},
): Promise<Refresh> {
	const stored = await bucket.head(BLOCKLIST_KEY)
	const upstreamEtag = stored?.customMetadata?.upstreamEtag ?? ''
	const previous = stored === null ? null : Number(stored.customMetadata?.count ?? 0)

	const headers = new Headers({ 'user-agent': 'sousvide-aislist' })

	if (upstreamEtag !== '') {
		headers.set('if-none-match', upstreamEtag)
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

	await bucket.put(BLOCKLIST_KEY, JSON.stringify(blocklist), {
		httpMetadata: {
			contentType: 'application/json; charset=utf-8',
			cacheControl: 'public, max-age=3600',
		},
		customMetadata: { count: `${count}`, upstreamEtag: response.headers.get('etag') ?? '' },
	})

	return { changed: true, count, previous }
}
