import { afterAll, afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test'

import { LOAD_FAILED, PlayerError, SESSION_EXPIRED } from '@sousvide/player/errors'
import { playbackFactory } from '@sousvide/player/testing/factories/playback'
import { Window } from 'happy-dom'

import { holdTicket, ticketHeaders } from '#/lib/playback-ticket'
import { TICKET_HEADER } from '#/lib/ticket'
import { watchDocumentFactory } from '#tests/factories/watch-document'

import type { WatchDocument, WatchPartError } from '../api'
import { AppPlayerBackend, type AppPlayerBackendOptions } from './backend'

const page = new Window({ url: 'http://localhost' })

const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')

const VIDEO_ID = 'abcdefghijk'

/** A signal nothing aborts. */
const SIGNAL = new AbortController().signal

/** A ticket for the spec's video; the client reads its fields without verifying the signature. */
const TICKET = `1800000000.1800000900.${VIDEO_ID}.${'a'.repeat(43)}`

const RENEWED = `1800000000.1800001800.${VIDEO_ID}.${'a'.repeat(43)}`

function spyOnFetch() {
	return spyOn(globalThis, 'fetch')
}

function document(overrides: Partial<WatchDocument> = {}): Response {
	return Response.json(watchDocumentFactory.build(overrides))
}

/** What `promise` rejected with. */
async function rejection(promise: Promise<unknown>): Promise<Error> {
	try {
		await promise
	} catch (error) {
		if (error instanceof Error) {
			return error
		}
	}

	throw new Error('Expected a rejection with an Error')
}

function refused(code: WatchPartError['code'], message: string): Response {
	return document({ playback: null, errors: { playback: { code, message } } })
}

async function lookup(backend: AppPlayerBackend, reload = false, signal = SIGNAL) {
	return backend.playback(VIDEO_ID, 'dash', { reload, signal })
}

describe('AppPlayerBackend', () => {
	let fetchSpy: ReturnType<typeof spyOnFetch>

	beforeAll(() => {
		Object.defineProperty(globalThis, 'location', { configurable: true, value: page.location })
		fetchSpy = spyOnFetch()
	})

	afterEach(() => {
		fetchSpy.mockReset()
		holdTicket(null)
	})

	afterAll(async () => {
		fetchSpy.mockRestore()

		if (originalLocation) {
			Object.defineProperty(globalThis, 'location', originalLocation)
		} else {
			Reflect.deleteProperty(globalThis, 'location')
		}

		await page.happyDOM.close()
	})

	describe('playback', () => {
		it('asks for the playback with the ticket and answers it', async () => {
			const playback = playbackFactory.build()
			fetchSpy.mockResolvedValueOnce(document({ playback }))
			const backend = new AppPlayerBackend({ ticket: TICKET })

			expect(await lookup(backend)).toEqual(playback)
			const [url, options] = fetchSpy.mock.calls[0] ?? []
			expect(url).toBe(`/api/watch/${VIDEO_ID}?parts=playback&protocol=dash`)
			expect(new Headers(options?.headers).get(TICKET_HEADER)).toBe(TICKET)
		})

		it('brings the SponsorBlock segments along on a first load only', async () => {
			const segment = { id: 's', category: 'sponsor', action: 'skip', start: 1, end: 2 } as const
			const onSegments = mock<NonNullable<AppPlayerBackendOptions['onSegments']>>()
			fetchSpy.mockImplementation(
				Object.assign(
					async () =>
						document({
							playback: playbackFactory.build(),
							segments: [segment],
							pending: ['segments'],
						}),
					{ preconnect: fetch.preconnect },
				),
			)
			const backend = new AppPlayerBackend({ ticket: null, onSegments })

			await lookup(backend)
			await lookup(backend, true)

			expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
				`/api/watch/${VIDEO_ID}?parts=playback%2Csegments&protocol=dash`,
				`/api/watch/${VIDEO_ID}?parts=playback&protocol=dash`,
			])
			expect(onSegments.mock.calls).toEqual([[[segment], true]])
		})

		it('hands no segments to a load that was replaced', async () => {
			const onSegments = mock<NonNullable<AppPlayerBackendOptions['onSegments']>>()
			const controller = new AbortController()
			fetchSpy.mockImplementationOnce(
				Object.assign(
					async () => {
						controller.abort()

						return document({ playback: playbackFactory.build(), segments: [] })
					},
					{ preconnect: fetch.preconnect },
				),
			)
			const backend = new AppPlayerBackend({ ticket: null, onSegments })

			await lookup(backend, false, controller.signal)

			expect(onSegments).not.toHaveBeenCalled()
		})

		it.each([
			['a TICKET_REQUIRED part', () => refused('TICKET_REQUIRED', ''), SESSION_EXPIRED],
			['an UNPLAYABLE part', () => refused('UNPLAYABLE', 'Private video'), 'Private video'],
			['a bare UNPLAYABLE part', () => refused('UNPLAYABLE', ''), 'Unplayable video'],
			['a BLOCKED part', () => refused('BLOCKED', 'Blocked here'), 'Blocked here'],
			['an UPSTREAM part', () => refused('UPSTREAM', 'YouTube failed'), LOAD_FAILED],
			['a 400', () => new Response(null, { status: 400 }), 'Invalid video ID'],
			['a 403', () => new Response(null, { status: 403 }), LOAD_FAILED],
			['a 302', () => new Response(null, { status: 302 }), LOAD_FAILED],
		] as const)('refuses for good after %s, showing "%s"', async (_label, answer, shown) => {
			fetchSpy.mockResolvedValueOnce(answer())
			const error = await rejection(lookup(new AppPlayerBackend({ ticket: null })))

			expect(error).toBeInstanceOf(PlayerError)
			expect(error.message).toBe(shown)
		})

		it.each([
			['a 429', async () => new Response(null, { status: 429 })],
			['a 503', async () => new Response(null, { status: 503 })],
			[
				'a network failure',
				async () => {
					throw new TypeError('Failed to fetch')
				},
			],
		] as const)('leaves a lookup worth retrying after %s', async (_label, answer) => {
			fetchSpy.mockImplementationOnce(Object.assign(answer, { preconnect: fetch.preconnect }))
			const error = await rejection(lookup(new AppPlayerBackend({ ticket: null })))

			expect(error).not.toBeInstanceOf(PlayerError)
		})
	})

	describe('access', () => {
		it('is the ticket of the video it follows, and none without one', () => {
			const backend = new AppPlayerBackend({ ticket: null })
			expect(backend.access()).toBeNull()
			expect(backend.headers()).toEqual({})
			backend.follow({ ticket: TICKET })
			expect(backend.access()).toMatchObject({ videoId: VIDEO_ID, expiresAt: 1_800_000_900_000 })
			expect(ticketHeaders()).toEqual({ [TICKET_HEADER]: TICKET })
		})

		it('holds a renewed ticket only once told to, and for the page too', async () => {
			fetchSpy.mockResolvedValueOnce(document({ ticket: RENEWED }))
			const backend = new AppPlayerBackend({ ticket: TICKET })

			const renewal = await backend.renewAccess({
				signal: SIGNAL,
				wanted: () => true,
			})

			expect(backend.headers()).toEqual({ [TICKET_HEADER]: TICKET })
			expect('hold' in renewal).toBe(true)

			if ('hold' in renewal) {
				renewal.hold()
			}

			expect(backend.headers()).toEqual({ [TICKET_HEADER]: RENEWED })
			expect(ticketHeaders()).toEqual({ [TICKET_HEADER]: RENEWED })
			expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
				`/api/watch/${VIDEO_ID}?parts=ticket`,
			])
		})

		it('does not mint a ticket for a renewal nobody wants any more', async () => {
			fetchSpy.mockResolvedValueOnce(
				document({ ticket: null, errors: { ticket: { code: 'TICKET_REQUIRED', message: '' } } }),
			)
			const backend = new AppPlayerBackend({ ticket: TICKET })

			const renewal = await backend.renewAccess({
				signal: SIGNAL,
				wanted: () => false,
			})

			expect(renewal).toEqual({ retry: true })
			expect(fetchSpy).toHaveBeenCalledTimes(1)
		})

		it.each([
			[401, false],
			[429, true],
			[503, true],
		])('after a %i, says whether renewing is worth another try', async (status, retry) => {
			fetchSpy.mockResolvedValueOnce(new Response(null, { status }))

			const renewal = await new AppPlayerBackend({ ticket: TICKET }).renewAccess({
				signal: SIGNAL,
				wanted: () => true,
			})

			expect(renewal).toEqual({ retry })
		})
	})

	it('sends the SABR reload context as URL-safe base64 with the ticket', async () => {
		fetchSpy.mockResolvedValueOnce(new Response())
		const backend = new AppPlayerBackend({ ticket: TICKET })

		await backend.reloadSabr(VIDEO_ID, new Uint8Array([251, 255, 191, 1]), SIGNAL)

		const [url, options] = fetchSpy.mock.calls[0] ?? []
		expect(url).toBe(`/player/${VIDEO_ID}/sabr`)
		expect(options?.method).toBe('POST')
		expect(new Headers(options?.headers).get(TICKET_HEADER)).toBe(TICKET)
		expect(options?.body).toBe(JSON.stringify({ reloadPlaybackContext: '-_-_AQ==' }))
	})

	it.each([
		[204, true],
		[503, false],
	])('can mint a PO token after a %i', async (status, mintable) => {
		fetchSpy.mockResolvedValueOnce(new Response(null, { status }))

		expect(await new AppPlayerBackend({ ticket: null }).canMintPoToken(VIDEO_ID, SIGNAL)).toBe(
			mintable,
		)
		expect(fetchSpy.mock.calls[0]?.[0]).toBe(`/player/${VIDEO_ID}/po-token`)
	})

	it.each([
		[200, true],
		[502, false],
	])('is reachable after a %i from the health check', async (status, reachable) => {
		fetchSpy.mockResolvedValueOnce(new Response(null, { status }))

		expect(await new AppPlayerBackend({ ticket: null }).reachable(SIGNAL)).toBe(reachable)
		expect(fetchSpy.mock.calls[0]?.[0]).toBe('/healthz')
	})

	describe('routes', () => {
		const backend = new AppPlayerBackend({ ticket: null })

		it('sends Google requests through the proxy and keeps our own', () => {
			expect(
				backend.requestUrl(new URL('https://rr1.googlevideo.com/videoplayback?id=1&itag=18')).href,
			).toBe('http://localhost/player/proxy/videoplayback?id=1&itag=18&__host=rr1.googlevideo.com')
			expect(backend.requestUrl(new URL('http://localhost/player/abc/license')).href).toBe(
				'http://localhost/player/abc/license',
			)
		})

		it('places live VP9 segments on our own origin', () => {
			expect(backend.liveSegmentUrl('abc', 248)).toBe('http://localhost/player/abc/live/248/')
		})

		it.each([
			['http://localhost/player/proxy/videoplayback?id=1', 'media'],
			[`http://localhost/player/${VIDEO_ID}/live/248/7`, 'media'],
			['http://localhost/player/proxy/api/manifest/dash/id/1', 'manifest'],
			[`http://localhost/player/${VIDEO_ID}/license`, 'server'],
			['http://localhost/api/watch/abcdefghijk', null],
			['https://rr1.googlevideo.com/player/proxy/videoplayback', null],
		] as const)('reads %s as %s', (url, kind) => {
			expect(backend.requestKind(new URL(url))).toBe(kind)
		})
	})
})
