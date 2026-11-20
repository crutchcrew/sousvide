import { describe, expect, it } from 'bun:test'

import { probeHlsMaster } from './hls-probe'
import type { UpstreamInit } from './upstream-fetch'

const masterUrl =
	'https://manifest.googlevideo.com/api/manifest/hls_variant/id/x/playlist/index.m3u8'

const masterBody = [
	'#EXTM3U',
	'#EXT-X-STREAM-INF:BANDWIDTH=1',
	'https://manifest.googlevideo.com/api/manifest/hls_playlist/id/x/itag/1/index.m3u8',
	'#EXT-X-STREAM-INF:BANDWIDTH=2',
	'https://manifest.googlevideo.com/api/manifest/hls_playlist/id/x/itag/2/index.m3u8',
].join('\n')

function stub(master: Response, media = new Response('#EXTM3U', { status: 200 })) {
	const urls: string[] = []
	const signals: (AbortSignal | undefined)[] = []

	async function fetcher(url: URL, init: UpstreamInit) {
		urls.push(url.href)
		signals.push(init.signal)

		const response = await Promise.resolve(urls.length === 1 ? master : media)

		return response
	}

	return { fetcher, urls, signals }
}

describe('probeHlsMaster', () => {
	it('answers dead when the first media playlist is 404', async () => {
		const { fetcher, urls } = stub(new Response(masterBody), new Response('', { status: 404 }))

		expect(await probeHlsMaster(masterUrl, fetcher)).toBe('dead')
		expect(urls[1]).toBe(
			'https://manifest.googlevideo.com/api/manifest/hls_playlist/id/x/itag/1/index.m3u8',
		)
	})
	it('gives both fetches one deadline, so a slow master does not buy the playlist a second budget', async () => {
		const { fetcher, signals } = stub(new Response(masterBody))

		await probeHlsMaster(masterUrl, fetcher)

		expect(signals).toHaveLength(2)
		expect(signals[1]).toBe(signals[0])
	})

	it('answers ok when the first media playlist is 200', async () => {
		const { fetcher } = stub(new Response(masterBody))

		expect(await probeHlsMaster(masterUrl, fetcher)).toBe('ok')
	})
	it('answers dead when the master is 403', async () => {
		const { fetcher } = stub(new Response('', { status: 403 }))

		expect(await probeHlsMaster(masterUrl, fetcher)).toBe('dead')
	})
	it('answers dead when the master lists no variant', async () => {
		const { fetcher, urls } = stub(new Response('#EXTM3U\n#EXT-X-VERSION:3\n\n'))

		expect(await probeHlsMaster(masterUrl, fetcher)).toBe('dead')
		expect(urls).toHaveLength(1)
	})
	it('answers unknown when the fetcher throws', async () => {
		expect(
			await probeHlsMaster(masterUrl, async () => {
				await Promise.resolve()

				throw new Error('timeout')
			}),
		).toBe('unknown')
	})
	it('resolves a relative variant URI against the master URL', async () => {
		const { fetcher, urls } = stub(
			new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n../../hls_playlist/a.m3u8'),
		)

		await probeHlsMaster(masterUrl, fetcher)

		expect(urls[1]).toBe(
			'https://manifest.googlevideo.com/api/manifest/hls_variant/id/hls_playlist/a.m3u8',
		)
	})
})
