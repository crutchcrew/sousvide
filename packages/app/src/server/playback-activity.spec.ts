import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'

import { cached } from './cache'
import { maybeWatching } from './playback-activity'
import { upstreamFetch } from './upstream-fetch'
import { getVideoDocument } from './video-document'

const MINUTE_MS = 60_000

let start = Date.now()

/** Asks for `url` with an aborted signal, so nothing leaves the machine. */
async function request(url: string): Promise<void> {
	await upstreamFetch(new URL(url), {
		method: 'GET',
		headers: new Headers(),
		signal: AbortSignal.abort(),
	}).catch(() => null)
}

describe('playback activity', () => {
	beforeEach(() => {
		// An hour after the last test, so nothing it did counts any more.
		start += 60 * MINUTE_MS
		setSystemTime(start)
	})

	afterEach(() => {
		setSystemTime()
	})

	it.each([
		'https://rr1---sn-abc.googlevideo.com/videoplayback?itag=18',
		'https://rr1---sn-abc.googlevideo.com/videoplayback/id/abc/sq/1',
		'https://manifest.googlevideo.com/api/manifest/hls_playlist/id/abc',
	])('counts a request for %s for fifteen minutes', async (url) => {
		expect(maybeWatching(start)).toBe(false)

		await request(url)

		expect(maybeWatching(start + 15 * MINUTE_MS - 1)).toBe(true)
		expect(maybeWatching(start + 15 * MINUTE_MS)).toBe(false)
	})

	it('does not count captions', async () => {
		await request('https://www.youtube.com/api/timedtext?v=abc')

		expect(maybeWatching(start)).toBe(false)
	})

	it('counts a cached video document, whose stream URLs a client may play next', async () => {
		await cached('video:document:activity001', MINUTE_MS, async () => ({ recommended: [] }))

		await getVideoDocument('activity001')

		expect(maybeWatching(start)).toBe(true)
	})
})
