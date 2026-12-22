import type { LiveVp9Format } from '@sousvide/player/playback'

import { onOneAddress } from '#/server/youtube-proxy-retry'
import { onProxyRotation, overlapsRotation } from '#/server/youtube-proxy-rotation'

import { fetchPlayer, playbackInnertube } from './innertube'
import type { PlayerData } from './resolve'

interface Vp9Format extends LiveVp9Format {
	url: string
}

/** Plain IOS URLs for self-initializing live WebM segments. */
export function vp9Formats(data: PlayerData): Vp9Format[] {
	const formats: Vp9Format[] = []

	for (const format of data.streamingData?.adaptiveFormats ?? []) {
		const codecs = format.mimeType?.match(/codecs="(?<codecs>[^"]+)"/u)?.groups?.codecs

		if (
			format.mimeType?.startsWith('video/webm') !== true ||
			codecs === undefined ||
			!/^vp(?:9|09)(?:\.|$)/u.test(codecs) ||
			format.url === undefined ||
			format.itag === undefined ||
			format.width === undefined ||
			format.height === undefined ||
			format.bitrate === undefined
		) {
			continue
		}

		formats.push({
			itag: format.itag,
			width: format.width,
			height: format.height,
			fps: format.fps ?? 30,
			bandwidth: format.bitrate,
			// IOS's bare vp9 means profile 0, 8-bit; level 5.1 covers its 1440p/2160p live ladder.
			codecs: codecs === 'vp9' ? 'vp09.00.51.08' : codecs,
			url: format.url,
		})
	}

	return formats
}

/** All itags in one IOS response share its ei request budget; leave room below the observed ~10. */
const REQUESTS_PER_RESPONSE = 8

const IDLE_MS = 5 * 60_000

/** Bound signed URLs and refresh placeholders even when many different videos are requested. */
const MAX_POOL_VIDEOS = 64

interface PoolEntry {
	urls: Map<number, string>
	used: number
	refreshing?: Promise<void>
	lastUse: number
}

const pool = new Map<string, PoolEntry>()

// The pooled URLs only work from the address that asked for them.
onProxyRotation(() => {
	pool.clear()
})

function storeEntry(videoId: string, entry: PoolEntry): void {
	if (!pool.has(videoId) && pool.size >= MAX_POOL_VIDEOS) {
		let oldestId: string | null = null
		let oldestUse = Infinity

		for (const [id, candidate] of pool) {
			if (candidate.lastUse < oldestUse) {
				oldestId = id
				oldestUse = candidate.lastUse
			}
		}

		if (oldestId !== null) {
			pool.delete(oldestId)
		}
	}

	pool.set(videoId, entry)
}

/** An evicted refresh may finish after a new entry was created; keep the newer entry. */
function removeEntry(videoId: string, entry: PoolEntry): void {
	if (pool.get(videoId) === entry) {
		pool.delete(videoId)
	}
}

function evictIdle(): void {
	const cutoff = Date.now() - IDLE_MS

	for (const [videoId, entry] of pool) {
		if (entry.lastUse < cutoff && entry.refreshing === undefined) {
			pool.delete(videoId)
		}
	}
}

/**
 * Use the response fetched during resolution without spending another IOS /player call. `mark` is the
 * `rotationMark` from before that request: a response that overlaps a rotation may hold URLs of the old
 * address, so it is left out and the first segment asks for fresh ones.
 */
export function seedPool(videoId: string, data: PlayerData, mark: number): void {
	evictIdle()

	if (overlapsRotation(mark)) {
		return
	}

	const urls = new Map(vp9Formats(data).map(({ itag, url }) => [itag, url]))

	if (urls.size === 0) {
		return
	}

	const entry = pool.get(videoId)

	// Do not replace an in-flight refresh, or reset the budget when seeding the same response twice.
	if (
		entry !== undefined &&
		(entry.refreshing !== undefined ||
			(entry.urls.size === urls.size &&
				[...urls].every(([itag, url]) => entry.urls.get(itag) === url)))
	) {
		entry.lastUse = Date.now()

		return
	}

	storeEntry(videoId, { urls, used: 0, lastUse: Date.now() })
}

async function refreshPool(videoId: string, entry: PoolEntry): Promise<void> {
	try {
		const response = await onOneAddress(async () =>
			fetchPlayer(await playbackInnertube(), videoId, { client: 'IOS' }),
		)

		// The parse:false response has the raw /player wire shape shared with resolution.
		// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
		const data = response.data as PlayerData
		entry.urls = new Map(vp9Formats(data).map(({ itag, url }) => [itag, url]))
		entry.used = 0

		if (entry.urls.size === 0) {
			removeEntry(videoId, entry)
		}
	} catch (error) {
		removeEntry(videoId, entry)
		throw error
	}
}

function withSequence(url: string, sq: number): URL {
	const target = new URL(url)
	target.searchParams.set('sq', `${sq}`)

	return target
}

/** Reserve one shared request; on 403 refresh only if that response's URLs are still current. */
// oxlint-disable-next-line eslint/max-params
export async function segmentUrl(
	videoId: string,
	itag: number,
	sq: number,
	rejected?: URL,
): Promise<URL | null> {
	evictIdle()
	let entry = pool.get(videoId)

	if (entry === undefined) {
		entry = { urls: new Map(), used: REQUESTS_PER_RESPONSE, lastUse: Date.now() }
		storeEntry(videoId, entry)
	}

	entry.lastUse = Date.now()
	const current = entry.urls.get(itag)

	if (
		rejected !== undefined &&
		current !== undefined &&
		withSequence(current, sq).href === rejected.href
	) {
		entry.used = REQUESTS_PER_RESPONSE
	}

	// Re-check after awaiting: more than eight waiters must rotate again rather than overspend.
	while (entry.refreshing !== undefined || entry.used >= REQUESTS_PER_RESPONSE) {
		entry.refreshing ??= refreshPool(videoId, entry).finally(() => {
			entry.refreshing = undefined
		})
		// oxlint-disable-next-line eslint/no-await-in-loop
		await entry.refreshing
	}

	const url = entry.urls.get(itag)

	if (url === undefined) {
		return null
	}

	entry.used += 1
	entry.lastUse = Date.now()

	return withSequence(url, sq)
}
