import { afterAll, describe, expect, it, spyOn } from 'bun:test'

import { mediaOptions } from '#/server/invidious/media-http'
import { dashManifestUrl, hlsMasterUrl, videoplaybackUrl } from '#/server/invidious/media-urls'
import * as upstream from '#/server/upstream-fetch'
import * as documents from '#/server/video-document'
import { parseVideoDocument } from '#/server/video-document'
import { documentPlayerFactory } from '#tests/factories/video-document'

import { hls, signedDash, videoplayback } from './invidious-media'

function context(url: URL) {
	return {
		url,
		request: new Request(url, { headers: { Range: 'bytes=0-3', Authorization: 'secret' } }),
		params: {},
		locals: { user: null },
		clientAddress: '10.199.1.1',
	}
}

describe('invidious-media', () => {
	const fetch = spyOn(upstream, 'upstreamFetch')

	afterAll(() => {
		fetch.mockRestore()
	})

	it('relays signed media without IP binding, preserves ranges and strips credentials', async () => {
		fetch.mockResolvedValue(
			new Response(new Uint8Array([1, 2, 3, 4]), {
				status: 206,
				headers: {
					'Content-Type': 'video/mp4',
					'Content-Range': 'bytes 0-3/4',
					'Content-Length': '4',
				},
			}),
		)
		const now = Math.floor(Date.now() / 1000)

		const url = new URL(
			videoplaybackUrl('https://video.example', {
				upstreamUrl: `https://rr1.googlevideo.com/videoplayback?itag=137&id=x&sig=y&expire=${now + 60}`,
				videoId: 'wjZofJX0v4M',
				userId: 'alice',
				now,
			}),
		)

		const response = await videoplayback(context(url), true, false)
		const bytes = new Uint8Array(await response.arrayBuffer())
		expect({
			status: response.status,
			range: fetch.mock.calls[0]?.[1].headers.get('range'),
			auth: fetch.mock.calls[0]?.[1].headers.get('authorization'),
			bytes: [...bytes],
			cors: response.headers.get('Access-Control-Allow-Origin'),
		}).toEqual({ status: 206, range: 'bytes=0-3', auth: null, bytes: [1, 2, 3, 4], cors: '*' })
		url.searchParams.set('itag', '140')
		const invalid = await videoplayback(context(url), true, false)
		expect(invalid.status).toBe(401)
	})

	it('rejects bad DASH signatures before loading a document and answers media preflight', async () => {
		const ctx = {
			...context(new URL('https://video.example/api/manifest/dash/id/wjZofJX0v4M/1/bad')),
			params: { id: 'wjZofJX0v4M', exp: '1', sig: 'bad' },
		}

		const response = await signedDash(ctx, true, false)
		const options = mediaOptions(ctx)
		expect({
			status: response.status,
			methods: options.headers.get('Access-Control-Allow-Methods'),
			headers: options.headers.get('Access-Control-Allow-Headers'),
		}).toEqual({ status: 401, methods: 'GET, HEAD, OPTIONS', headers: 'Range, Authorization' })
	})

	it('answers 500 for SABR-only and DRM videos instead of building a manifest from raw formats', async () => {
		const doc = {
			...parseVideoDocument(documentPlayerFactory.build(), {}, null),
			adaptiveFormats: [],
			formatStreams: [],
			isUpcoming: false,
		}

		const load = spyOn(documents, 'getVideoDocument').mockResolvedValue(doc)
		const now = Math.floor(Date.now() / 1000)
		const manifest = new URL(dashManifestUrl('https://video.example', 'wjZofJX0v4M', now + 60))

		/* The path ends in /<id>/<exp>/<sig>, which is what the signed route reads back. */
		const [id = '', exp = '', sig = ''] = manifest.pathname.split('/').slice(-3)

		const ctx = {
			...context(manifest),
			params: { id, exp, sig },
		}

		const response = await signedDash(ctx, true, false)
		load.mockRestore()
		expect({
			status: response.status,
			body: await response.json(),
		}).toEqual({
			status: 500,
			body: { error: 'No playable direct formats (SABR or DRM)' },
		})
	})

	it('rewrites HLS masters and variants into signed CORS routes', async () => {
		const now = Math.floor(Date.now() / 1000)

		const master = `https://manifest.googlevideo.com/api/manifest/hls_variant/expire/${now + 60}/index.m3u8`

		const media = `https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/${
			now + 60
		}/index.m3u8`

		fetch.mockResolvedValueOnce(
			new Response(
				`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="avc1.640028,mp4a.40.2"\n${media}\n`,
			),
		)
		const url = new URL(hlsMasterUrl('https://video.example', 'wjZofJX0v4M', master, now + 60))

		const ctx = {
			...context(url),
			params: { rest: url.pathname.slice('/api/manifest/hls_variant/'.length) },
		}

		const response = await hls(ctx, true, false)
		const text = await response.text()
		expect({
			status: response.status,
			cors: response.headers.get('Access-Control-Allow-Origin'),
		}).toEqual({ status: 200, cors: '*' })

		const variantPath = text
			.split('\n')
			.find((line) => line.startsWith('/api/manifest/hls_variant/'))

		expect(variantPath).toBeDefined()
		const variant = new URL(variantPath ?? '', url)
		fetch.mockResolvedValueOnce(
			new Response(
				'#EXTM3U\n#EXTINF:2,\nhttps://rr1.googlevideo.com/videoplayback/id/x/file/seg.ts\n',
			),
		)

		const result = await hls(
			{
				...context(variant),
				params: { rest: variant.pathname.slice('/api/manifest/hls_variant/'.length) },
			},
			true,
			false,
		)

		expect(await result.text()).toContain('/api/manifest/hls_variant/wjZofJX0v4M/')
	})
})
