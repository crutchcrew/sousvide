// oxlint-disable eslint/max-lines -- expiry and receiver route tests share the real signer and URL fixtures

import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import type { APIContext } from 'astro'

import { airplayPath } from '#/server/airplay-master'
import type { AirplayName } from '#/server/auth/airplay-urls'
import { airplayUrls } from '#/server/auth/token-service'
import { LIMITS } from '#/server/limits'
import * as policy from '#/server/policy'
import * as upstream from '#/server/upstream-fetch'
import { apiContextStub } from '#tests/setup/astro'

import { airplayRelay } from './airplay'

const VIDEO = 'DLOQOUWmRpI'

const NOW_SEC = 1_791_660_000

const NOW = NOW_SEC * 1000 + 999

const MASTER = 'https://manifest.googlevideo.com/api/manifest/hls_variant/'

const MEDIA = 'https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1791671074/'

const SEGMENT = 'https://rr4---sn-xxxx.googlevideo.com/videoplayback/id/video/file/seg.ts'

const MASTER_TEXT = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="avc1.4d401f,mp4a.40.2"
${MEDIA}
#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="vp09.00.40.08,mp4a.40.2"
${MEDIA}vp9/
`

const MIB = 1024 * 1024

const PLAYLIST_LIMITS = [
	{ name: 'master.m3u8', upstream: MASTER, limit: 2 * MIB },
	{ name: 'media.m3u8', upstream: MEDIA, limit: 16 * MIB },
] satisfies { name: AirplayName; upstream: string; limit: number }[]

let addressCount = 0

/** Keep receiver buckets separate from other route tests. */
function freshAddress(): string {
	addressCount += 1

	return `10.222.${Math.floor(addressCount / 250)}.${addressCount % 250}`
}

interface Call {
	name?: AirplayName
	upstream?: string
	exp?: number
	signature?: string
	params?: Record<string, string | undefined>
	query?: string
	method?: string
	address?: string
	headers?: Record<string, string>
}

function context(call: Call = {}): APIContext {
	const claims = {
		videoId: VIDEO,
		exp: call.exp ?? NOW_SEC + 60,
		name: call.name ?? 'master.m3u8',
		upstream: call.upstream ?? MASTER,
	} satisfies Parameters<typeof airplayUrls.sign>[0]

	const signature = call.signature ?? airplayUrls.sign(claims)

	const url = new URL(airplayPath(claims, signature), 'http://localhost')

	if (call.query !== undefined) {
		url.search = call.query
	}

	return apiContextStub(new Request(url, { method: call.method ?? 'GET', headers: call.headers }), {
		params: {
			id: VIDEO,
			exp: `${claims.exp}`,
			sig: signature,
			name: claims.name,
			...call.params,
		},
		clientAddress: call.address ?? freshAddress(),
	})
}

/** Records warnings without printing them. */
function muteWarnings() {
	return spyOn(invariant, 'warn').mockImplementation(() => {
		// The mock records the call.
	})
}

function receiverMocks(): void {
	beforeEach(() => {
		spyOn(Date, 'now').mockReturnValue(NOW)
	})

	afterEach(() => {
		spyOn(Date, 'now').mockRestore()
		spyOn(upstream, 'upstreamFetch').mockRestore()
		spyOn(policy, 'needsSignIn').mockRestore()
		spyOn(invariant, 'warn').mockRestore()
	})
}

describe('AirPlay relay', () => {
	describe('airplayRelay validation', () => {
		receiverMocks()

		it.each([
			{ params: { id: 'bad' } },
			{ params: { exp: 'abc' } },
			{ params: { exp: '1234567890123' } },
			{ params: { sig: 'short' } },
			{ params: { name: 'bad' } },
			{ query: '' },
			{ query: '?u=invalid' },
		])('rejects malformed receiver requests: %j', async (call) => {
			const response = await airplayRelay(context(call))
			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({ error: 'invalid' })
		})

		it('rejects tampered and expired signatures', async () => {
			const signed = context()
			const signature = signed.params.sig ?? ''
			signed.params.sig = `${signature.startsWith('a') ? 'b' : 'a'}${signature.slice(1)}`

			const tampered = await airplayRelay(signed)
			const expired = await airplayRelay(context({ exp: NOW_SEC }))
			expect(tampered.status).toBe(401)
			expect(expired.status).toBe(401)
		})

		it.each([
			{ upstream: 'https://evil.example/videoplayback' },
			{ name: 'seg.ts', upstream: MEDIA },
			{ upstream: SEGMENT },
			{ upstream: MEDIA },
			{ name: 'media.m3u8', upstream: MASTER },
			{ upstream: MASTER.replace('https:', 'http:') },
		] satisfies Call[])('rejects signed disallowed targets: %j', async (call) => {
			const response = await airplayRelay(context(call))
			expect(response.status).toBe(404)
		})

		it('allows only GET and HEAD before checking signatures', async () => {
			const response = await airplayRelay(context({ method: 'POST', signature: 'a'.repeat(43) }))
			expect(response.status).toBe(405)
			expect(response.headers.get('allow')).toBe('GET, HEAD')
		})
	})

	describe('airplayRelay playlists', () => {
		receiverMocks()

		it.each(['GET', 'HEAD'])(
			'rewrites the master for %s with safe response headers',
			async (method) => {
				const fetch = spyOn(upstream, 'upstreamFetch').mockResolvedValue(new Response(MASTER_TEXT))
				const response = await airplayRelay(context({ method, headers: { cookie: 'secret=1' } }))
				expect(response.status).toBe(200)
				expect(response.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
				expect(response.headers.get('cache-control')).toBe('no-store')
				expect(response.headers.get('x-content-type-options')).toBe('nosniff')
				expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
				expect(fetch.mock.lastCall?.[1].method).toBe('GET')
				expect([...new Headers(fetch.mock.lastCall?.[1].headers)]).toEqual([])
				const body = await response.text()

				if (method === 'HEAD') {
					expect(body).toBe('')
				} else {
					const paths = body.split('\n').filter((line) => line.startsWith('/player/'))

					const claims = {
						videoId: VIDEO,
						exp: NOW_SEC + 60,
						name: 'media.m3u8',
						upstream: MEDIA,
					} satisfies Parameters<typeof airplayUrls.sign>[0]

					expect(paths).toHaveLength(1)
					expect(paths[0]).toBe(airplayPath(claims, airplayUrls.sign(claims)))
					expect(body).not.toContain('vp09')
				}
			},
		)

		it('cancels non-200 upstream playlists, answers 502 and logs the status', async () => {
			const warn = muteWarnings()
			const rejected = new Response('forbidden', { status: 403 })
			const cancel = spyOn(rejected.body ?? new ReadableStream(), 'cancel')
			spyOn(upstream, 'upstreamFetch').mockResolvedValue(rejected)
			const response = await airplayRelay(context({ name: 'media.m3u8', upstream: MEDIA }))
			expect(response.status).toBe(502)
			expect(cancel).toHaveBeenCalledTimes(1)
			expect(warn.mock.calls).toEqual([['[airplay]', VIDEO, 'media.m3u8: upstream answered 403']])
		})

		it.each(
			PLAYLIST_LIMITS.flatMap((playlist) => [
				{ ...playlist, method: 'GET' },
				{ ...playlist, method: 'HEAD' },
			]),
		)('aborts and logs an oversized streamed $name for $method', async ({ limit, ...call }) => {
			const warn = muteWarnings()
			// Fewer characters than the limit, but more UTF-8 bytes than it across two chunks.
			const chunk = new TextEncoder().encode('é'.repeat(limit / 4))

			const cancel = mock(() => {
				// The mock records cancellation of the infinite upstream stream.
			})

			let chunks = 0

			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					controller.enqueue(chunks === 0 ? chunk : new Uint8Array(chunk.byteLength + 1))
					chunks += 1
				},
				cancel,
			})

			const fetch = spyOn(upstream, 'upstreamFetch').mockResolvedValue(
				new Response(body, { headers: { 'content-length': '1' } }),
			)

			const response = await airplayRelay(context(call))
			expect(response.status).toBe(502)
			expect(await response.text()).toBe('')
			expect(fetch.mock.lastCall?.[1].signal?.aborted).toBe(true)
			expect(cancel).toHaveBeenCalledTimes(1)
			expect(warn).toHaveBeenCalledTimes(1)
			expect(warn.mock.lastCall?.slice(0, 3)).toEqual(['[airplay]', VIDEO, call.name])
			expect(`${warn.mock.lastCall?.[3]}`).toBe(
				`PlaylistSizeError: Playlist exceeds ${limit} bytes`,
			)
		})

		/* Measured 2026-12-28: a video of 3 h 47 min has 2,474 segments in a 3.1 MB playlist. */
		it('rewrites every segment of a long video whose media playlist is over 3 MB', async () => {
			const segments = Array.from({ length: 2474 }, (_, index) =>
				SEGMENT.replace('/file/', `/sig/${'a'.repeat(1150)}/sq/${index}/file/`),
			)

			const text = `#EXTM3U\n${segments.map((url) => `#EXTINF:5.5,\n${url}\n`).join('')}#EXT-X-ENDLIST\n`
			expect(text.length).toBeGreaterThan(3_000_000)
			spyOn(upstream, 'upstreamFetch').mockResolvedValue(new Response(text))
			const response = await airplayRelay(context({ name: 'media.m3u8', upstream: MEDIA }))
			expect(response.status).toBe(200)
			const body = await response.text()
			const lines = body.split('\n')
			const paths = lines.filter((line) => line.startsWith('/player/'))

			expect(paths.map((path) => new URL(path, MEDIA).searchParams.get('u'))).toEqual(segments)
			expect(lines.at(-2)).toBe('#EXT-X-ENDLIST')
		})

		it('accepts exactly 16 MiB and decodes UTF-8 split across stream chunks', async () => {
			const prefix = '#EXTM3U\n#'
			const remaining = 16 * MIB - prefix.length
			const text = prefix + 'é'.repeat(Math.floor(remaining / 2)) + 'x'.repeat(remaining % 2)
			const bytes = new TextEncoder().encode(text)

			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(bytes.subarray(0, prefix.length + 1))
					controller.enqueue(bytes.subarray(prefix.length + 1))
					controller.close()
				},
			})

			const fetch = spyOn(upstream, 'upstreamFetch').mockResolvedValue(new Response(body))
			const response = await airplayRelay(context({ name: 'media.m3u8', upstream: MEDIA }))
			expect(response.status).toBe(200)
			expect(await response.text()).toBe(text)
			expect(fetch.mock.lastCall?.[1].signal?.aborted).toBe(false)
		})

		it('answers 502 when playlist rewriting or fetching fails', async () => {
			const fetch = spyOn(upstream, 'upstreamFetch').mockResolvedValue(
				new Response('#EXTM3U\n#EXTINF:5.9059,\nhttps://evil.example/videoplayback\n'),
			)

			const disallowed = await airplayRelay(context({ name: 'media.m3u8', upstream: MEDIA }))
			expect(disallowed.status).toBe(502)
			fetch.mockRejectedValue(new Error('upstream unavailable'))
			const failed = await airplayRelay(context())
			expect(failed.status).toBe(502)
		})
	})

	describe('airplayRelay segments and access', () => {
		receiverMocks()

		it.each([
			['seg.ts', 'video/mp2t'],
			['seg.mp4', 'video/mp4'],
			['seg.m4s', 'video/iso.segment'],
			['seg.bin', 'application/octet-stream'],
		] satisfies [AirplayName, string][])(
			'relays %s bytes with MIME type %s',
			async (name, contentType) => {
				const bytes = new Uint8Array([0, 1, 255])

				const fetch = spyOn(upstream, 'upstreamFetch').mockResolvedValue(
					new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }),
				)

				const response = await airplayRelay(
					context({
						name,
						upstream: SEGMENT,
						headers: { range: 'bytes=0-2', cookie: 'secret=1', 'x-sousvide-ticket': 'secret' },
					}),
				)

				expect(response.status).toBe(200)
				expect(response.headers.get('content-type')).toBe(contentType)
				expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
				expect([...new Headers(fetch.mock.lastCall?.[1].headers)]).toEqual([['range', 'bytes=0-2']])
			},
		)

		/* Measured 2026-11-14: the master, three playlists and 120 segments, in 4.2 s. */
		it('serves two AVPlayer starts back to back, 124 requests each', async () => {
			spyOn(upstream, 'upstreamFetch').mockImplementation(async () => {
				await Promise.resolve()

				return new Response('bytes')
			})

			const address = freshAddress()
			const statuses = new Set<number>()

			for (let i = 0; i < 2 * 124; i += 1) {
				// Drain each body to release its stream slot before the next request.
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await airplayRelay(context({ name: 'seg.ts', upstream: SEGMENT, address }))
				statuses.add(response.status)
				// oxlint-disable-next-line eslint/no-await-in-loop
				await response.text()
			}

			expect([...statuses]).toEqual([200])
		})

		it('charges the bucket of receiver requests and keeps other addresses independent', async () => {
			const fetch = spyOn(upstream, 'upstreamFetch').mockImplementation(async () => {
				await Promise.resolve()

				return new Response('bytes')
			})

			const address = freshAddress()

			for (let i = 0; i < LIMITS.airplayRequests.capacity; i += 1) {
				// Drain each body to release its stream slot before the next request.
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await airplayRelay(context({ name: 'seg.ts', upstream: SEGMENT, address }))
				expect(response.status).toBe(200)
				// oxlint-disable-next-line eslint/no-await-in-loop
				await response.text()
			}

			const response = await airplayRelay(context({ name: 'seg.ts', upstream: SEGMENT, address }))
			expect(response.status).toBe(429)
			expect(response.headers.get('retry-after')).not.toBeNull()
			expect(fetch).toHaveBeenCalledTimes(LIMITS.airplayRequests.capacity)
			const other = await airplayRelay(context({ name: 'seg.ts', upstream: SEGMENT }))
			expect(other.status).toBe(200)
			await other.text()
		})

		it('serves a signed URL in private mode without a cookie or ticket', async () => {
			const signIn = spyOn(policy, 'needsSignIn').mockReturnValue(true)
			spyOn(upstream, 'upstreamFetch').mockResolvedValue(new Response(MASTER_TEXT))
			const response = await airplayRelay(context())
			expect(response.status).toBe(200)
			expect(signIn).not.toHaveBeenCalled()
			await response.text()
		})
	})
})
