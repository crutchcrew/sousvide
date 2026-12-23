import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { Innertube } from 'youtubei.js'

import { rotateProxy, stubFetch } from '#tests/helpers/proxy-rotation'

import { cached } from './cache'
import { render } from './metrics'
import { createClientHolder } from './youtube'
import {
	createProxyRotation,
	onProxyRotation,
	overlapsRotation,
	rotationMark,
} from './youtube-proxy-rotation'

const HOOK = 'http://proxy.test/rotate'

function respond(factory: () => Response): typeof fetch {
	return stubFetch(async () => factory())
}

function count(result: string): number {
	const line = render()
		.split('\n')
		.find((row) => row.startsWith(`sousvide_youtube_proxy_rotations_total{result="${result}"}`))

	return Number(line?.split(' ').at(-1) ?? 0)
}

describe('YouTube proxy rotation', () => {
	afterEach(() => {
		spyOn(globalThis, 'fetch').mockRestore()
		spyOn(Innertube, 'create').mockRestore()
		spyOn(invariant, 'log').mockRestore()
	})

	it('does nothing without a hook', async () => {
		const fetcher = spyOn(globalThis, 'fetch')
		const request = createProxyRotation({})

		expect(await request('bot check')).toBe(false)
		expect(fetcher).not.toHaveBeenCalled()
	})

	it('shares one in-flight POST, then enforces 60 seconds from its end', async () => {
		let time = 0
		let resets = 0
		const { promise, resolve } = Promise.withResolvers<Response>()
		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(stubFetch(async () => promise))

		const request = createProxyRotation({
			url: HOOK,
			now: () => time,
			reset() {
				resets += 1
			},
		})

		const first = request('first')
		const second = request('second')
		expect(second).toBe(first)
		expect(fetcher).toHaveBeenCalledTimes(1)

		const [target, init] = fetcher.mock.calls[0] ?? []
		expect(target).toBe(HOOK)
		expect(init?.method).toBe('POST')
		expect(init?.signal).toBeInstanceOf(AbortSignal)

		time = 20_000
		resolve(new Response('new address'))
		expect(await first).toBe(true)
		expect(resets).toBe(1)

		const skipped = count('skipped')
		time = 79_999
		expect(await request('cooldown')).toBe(false)
		expect(fetcher).toHaveBeenCalledTimes(1)
		expect(count('skipped')).toBe(skipped + 1)

		fetcher.mockImplementation(respond(() => new Response('another address')))
		time = 80_000
		expect(await request('ready')).toBe(true)
		expect(fetcher).toHaveBeenCalledTimes(2)
	})

	it('allows three rotations in a rolling thirty minutes', async () => {
		let time = 0
		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(respond(() => new Response('ok')))
		const request = createProxyRotation({ url: HOOK, now: () => time })

		expect(await request('first')).toBe(true)
		time = 60_000
		expect(await request('second')).toBe(true)
		time = 120_000
		expect(await request('third')).toBe(true)

		time = 1_799_999
		expect(await request('over the limit')).toBe(false)
		expect(fetcher).toHaveBeenCalledTimes(3)

		time = 1_800_000
		expect(await request('first one left the window')).toBe(true)
		expect(fetcher).toHaveBeenCalledTimes(4)
	})

	it('gives searches one of the three rotations', async () => {
		let time = 0
		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(respond(() => new Response('ok')))
		const request = createProxyRotation({ url: HOOK, now: () => time })

		expect(await request('search', { forSearch: true })).toBe(true)
		time = 60_000
		expect(await request('search', { forSearch: true })).toBe(false)
		expect(await request('playback')).toBe(true)
		time = 120_000
		expect(await request('playback')).toBe(true)
		expect(fetcher).toHaveBeenCalledTimes(3)

		time = 1_800_000
		expect(await request('search', { forSearch: true })).toBe(true)
	})

	it('counts failures against the limit and leaves the clients alone', async () => {
		let time = 0
		let resets = 0
		const failed = count('failed')

		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
			respond(() => new Response('error', { status: 500 })),
		)

		const request = createProxyRotation({
			url: HOOK,
			now: () => time,
			reset() {
				resets += 1
			},
		})

		expect(await request('HTTP failure')).toBe(false)

		time = 60_000
		fetcher.mockImplementation(
			stubFetch(async () => {
				throw new Error('timeout')
			}),
		)
		expect(await request('transport failure')).toBe(false)

		time = 120_000
		fetcher.mockImplementation(respond(() => new Response('error', { status: 502 })))
		expect(await request('third failure')).toBe(false)

		time = 180_000
		expect(await request('limit reached')).toBe(false)
		expect(fetcher).toHaveBeenCalledTimes(3)
		expect(resets).toBe(0)
		expect(count('failed')).toBe(failed + 3)
	})

	it('logs the first request the limits skip and counts every one', async () => {
		let time = 0
		const logged = spyOn(invariant, 'log')
		spyOn(globalThis, 'fetch').mockImplementation(respond(() => new Response('ok')))
		const request = createProxyRotation({ url: HOOK, now: () => time })
		const skipped = count('skipped')

		function skipLines(): number {
			return logged.mock.calls.filter(([line]) => `${line}`.includes('result=skipped')).length
		}

		expect(await request('first')).toBe(true)
		expect(await request('cooldown')).toBe(false)
		expect(await request('cooldown again')).toBe(false)
		expect(count('skipped')).toBe(skipped + 2)
		expect(skipLines()).toBe(1)

		time = 60_000
		expect(await request('second')).toBe(true)
		expect(await request('next cooldown')).toBe(false)
		expect(skipLines()).toBe(2)
	})

	it('runs what registered for a rotation after a new address, not after a failure', async () => {
		let time = 0

		const listener = mock(() => {
			/* Counts the calls. */
		})

		onProxyRotation(listener)

		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
			respond(() => new Response('error', { status: 500 })),
		)

		const request = createProxyRotation({ url: HOOK, now: () => time })

		expect(await request('sidecar failed')).toBe(false)
		expect(listener).not.toHaveBeenCalled()

		time = 60_000
		fetcher.mockImplementation(respond(() => new Response('new address')))
		expect(await request('bot check')).toBe(true)
		expect(listener).toHaveBeenCalledTimes(1)
	})

	it('counts a rotation whose answer breaks off after the status', async () => {
		const reset = mock(() => {
			/* Counts the calls. */
		})

		const body = new ReadableStream({
			start(controller) {
				controller.error(new Error('cut off'))
			},
		})

		spyOn(globalThis, 'fetch').mockImplementation(respond(() => new Response(body)))

		expect(await createProxyRotation({ url: HOOK, reset })('bot check')).toBe(true)
		expect(reset).toHaveBeenCalledTimes(1)
	})

	it('tells which requests overlapped a rotation', async () => {
		const { promise, resolve } = Promise.withResolvers<Response>()
		spyOn(globalThis, 'fetch').mockImplementation(stubFetch(async () => promise))

		const before = rotationMark()
		expect(overlapsRotation(before)).toBe(false)

		const flight = createProxyRotation({ url: HOOK })('bot check')
		const during = rotationMark()
		expect(overlapsRotation(before)).toBe(true)

		resolve(new Response('new address'))
		await flight

		// Started before or during the rotation, failed after it: still its doing.
		expect(overlapsRotation(before)).toBe(true)
		expect(overlapsRotation(during)).toBe(true)
		expect(overlapsRotation(rotationMark())).toBe(false)
	})

	it('drops cached video documents, whose stream URLs belong to the old address', async () => {
		await import('./video-document')
		let loads = 0

		async function load(): Promise<number> {
			loads += 1

			return loads
		}

		expect(await cached('video:document:rotated0001', 60_000, load)).toBe(1)
		expect(await cached('video:info:rotated0001', 60_000, load)).toBe(2)

		await rotateProxy()

		expect(await cached('video:document:rotated0001', 60_000, load)).toBe(3)
		expect(await cached('video:info:rotated0001', 60_000, load)).toBe(2)
	})

	it('resets every client holder, so the next request creates a fresh client', async () => {
		const create = spyOn(Innertube, 'create').mockImplementation(
			async () => Promise.withResolvers<Innertube>().promise,
		)

		spyOn(globalThis, 'fetch').mockImplementation(respond(() => new Response('new address')))

		const metadata = createClientHolder({ retrieve_player: false })
		const playback = createClientHolder({ retrieve_player: true })
		metadata.get().catch(() => null)
		playback.get().catch(() => null)
		expect(create).toHaveBeenCalledTimes(2)
		expect(metadata.state().hasClient).toBe(true)

		expect(await createProxyRotation({ url: HOOK })('bot check')).toBe(true)
		expect(metadata.state().hasClient).toBe(false)
		expect(playback.state().hasClient).toBe(false)

		metadata.get().catch(() => null)
		playback.get().catch(() => null)
		expect(create).toHaveBeenCalledTimes(4)
	})
})
