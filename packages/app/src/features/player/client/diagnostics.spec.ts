// oxlint-disable eslint/max-lines -- The describe wrapper pushed this file past the limit.

import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn, vi } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'
import { PlaybackDiagnostics } from '@sousvide/player/engine/diagnostics'
import { SabrDiagnostics } from '@sousvide/player/engine/sabr-diagnostics'
import { Window } from 'happy-dom'

import { diagnosticBatch } from '../diagnostics'
import { DiagnosticsUpload } from './diagnostics-upload'

const page = new Window({ url: 'http://localhost' })

const browserGlobals = {
	window: page,
	self: page,
	document: page.document,
	navigator: page.navigator,
	location: page.location,
	addEventListener: page.addEventListener.bind(page),
}

const originalGlobals = Object.keys(browserGlobals).map(
	(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

for (const [name, value] of Object.entries(browserGlobals)) {
	Object.defineProperty(globalThis, name, { configurable: true, value })
}

const { default: shaka } = await import('@crutchcrew/shaka')

const collectors: PlaybackDiagnostics[] = []

const players: Shaka.Player[] = []

function collector() {
	const video = document.createElement('video')

	const diagnostics = new PlaybackDiagnostics(video, 'abcdefghijk', {
		protocol: 'sabr',
		listener: (context) => new DiagnosticsUpload(context),
		stallFlushDelayMs: 5,
	})

	collectors.push(diagnostics)

	return diagnostics
}

function spyOnFetch() {
	return spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
}

function spyOnBeacon() {
	return spyOn(navigator, 'sendBeacon').mockReturnValue(true)
}

describe('player diagnostics client', () => {
	let fetchSpy: ReturnType<typeof spyOnFetch>

	let beaconSpy: ReturnType<typeof spyOnBeacon>

	beforeAll(() => {
		fetchSpy = spyOnFetch()
		beaconSpy = spyOnBeacon()
	})

	afterEach(async () => {
		vi.useRealTimers()

		for (const active of collectors.splice(0)) {
			active.dispose()
		}

		await Promise.all(
			players.splice(0).map(async (player) => {
				await player.destroy()
			}),
		)
		fetchSpy.mockClear()
		beaconSpy.mockClear()
	})

	afterAll(async () => {
		fetchSpy.mockRestore()
		beaconSpy.mockRestore()

		for (const [name, descriptor] of originalGlobals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}

		await page.happyDOM.close()
	})

	async function uploaded() {
		const body = fetchSpy.mock.calls.at(-1)?.[1]?.body

		if (!(body instanceof Blob)) {
			throw new TypeError('Expected JSON Blob')
		}

		return diagnosticBatch.assert(JSON.parse(await body.text()))
	}

	it('retains only the newest 500 events and uses keepalive JSON batches', async () => {
		const diagnostics = collector()

		for (let index = 0; index < 510; index += 1) {
			diagnostics.record('retry', { attempt: index })
		}

		diagnostics.flush()
		const payload = await uploaded()

		expect(payload).toMatchObject({
			videoId: 'abcdefghijk',
			protocol: 'sabr',
			events: Array.from({ length: 500 }, (_, index) => ({ attempt: index + 10, type: 'retry' })),
		})
		expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', keepalive: true })
		diagnostics.flush()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
	})

	it('drops oldest events to respect the UTF-8 payload size limit', async () => {
		const diagnostics = collector()
		const buffered = Array.from({ length: 100 }, (_, index): [number, number] => [index, index + 1])

		for (let index = 0; index < 500; index += 1) {
			diagnostics.record('waiting', { buffered, currentTime: index })
		}

		diagnostics.flush()
		const body = fetchSpy.mock.calls[0]?.[1]?.body
		const payload = await uploaded()

		expect(body).toBeInstanceOf(Blob)
		expect(body instanceof Blob ? body.size : Infinity).toBeLessThanOrEqual(64 * 1024)
		expect(payload.events.length).toBeLessThan(500)
		expect(payload.events.at(-1)?.currentTime).toBe(499)
	})

	it('uses a JSON beacon on pagehide, and records nothing after disposal', () => {
		const diagnostics = collector()
		diagnostics.record('retry')
		page.dispatchEvent(new page.Event('pagehide'))

		expect(beaconSpy).toHaveBeenCalledWith('/player/diagnostics', expect.any(Blob))
		expect(fetchSpy).not.toHaveBeenCalled()
		diagnostics.dispose()
		diagnostics.record('retry')
		diagnostics.flush()
		expect(beaconSpy).toHaveBeenCalledTimes(1)
	})

	it('falls back to keepalive when a beacon cannot be queued', async () => {
		beaconSpy.mockReturnValueOnce(false)
		const diagnostics = collector()
		diagnostics.record('retry')
		diagnostics.flush(true)

		const payload = await uploaded()

		expect(payload.events).toMatchObject([{ type: 'retry' }])
	})

	it('creates a hex session id when randomUUID is unavailable', async () => {
		const descriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
		Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })

		try {
			const diagnostics = collector()
			diagnostics.record('retry')
			diagnostics.flush()
			const payload = await uploaded()
			expect(payload.sessionId).toMatch(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u)
		} finally {
			if (descriptor) {
				Object.defineProperty(crypto, 'randomUUID', descriptor)
			} else {
				Reflect.deleteProperty(crypto, 'randomUUID')
			}
		}
	})

	it('flushes on a Shaka error without serializing strings or objects in error data', async () => {
		const diagnostics = collector()
		const player = new shaka.Player()
		players.push(player)
		diagnostics.attach(player)

		const error = new shaka.util.Error(
			shaka.util.Error.Severity.RECOVERABLE,
			shaka.util.Error.Category.NETWORK,
			shaka.util.Error.Code.HTTP_ERROR,
			'https://example.com/?pot=secret',
			503,
			{
				cookie: 'secret',
			},
		)

		player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))

		const payload = await uploaded()

		expect(payload.events).toMatchObject([
			{ type: 'shaka-error', code: 1002, category: 1, severity: 1, data: [503] },
		])
		diagnostics.dispose()
		player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
		expect(fetchSpy).toHaveBeenCalledTimes(1)
	})

	it('flushes after the configured stall delay and records the end duration', async () => {
		vi.useFakeTimers()
		const diagnostics = collector()
		diagnostics.stall(true)
		vi.advanceTimersByTime(5)

		const startBatch = await uploaded()

		expect(startBatch.events.map(({ type }) => type)).toEqual(['stall-start', 'stall-timeout'])
		diagnostics.stall(false)
		diagnostics.flush(true)
		const body = beaconSpy.mock.calls.at(-1)?.[1]

		if (!(body instanceof Blob)) {
			throw new TypeError('Expected JSON Blob')
		}

		const endBatch = diagnosticBatch.assert(JSON.parse(await body.text()))

		expect(endBatch.events).toMatchObject([{ type: 'stall-end' }])
		expect(endBatch.events[0]?.durationMs).toBeGreaterThanOrEqual(5)
	})

	it('SABR summaries count attempts and bytes without transmitting the URL', async () => {
		const diagnostics = collector()
		const sabr = new SabrDiagnostics(diagnostics)

		const request = shaka.net.NetworkingEngine.makeRequest(
			['sabr://segment'],
			shaka.net.NetworkingEngine.defaultRetryParameters(),
		)

		const response = new Response()
		sabr.start(response, performance.now())
		sabr.addBytes(response, new Uint8Array(31))

		const summary = {
			uri: 'http://localhost/player/proxy?rn=17&pot=secret',
			request,
			response,
			metadata: { isSABR: true, timestamp: 1 },
			outcome: 'backoff' as const,
		}

		sabr.seenItags(
			response,
			Array.from({ length: 12 }, (_, index) => index + 140),
		)
		sabr.report(summary)
		sabr.report(summary)
		diagnostics.flush()

		const payload = await uploaded()

		expect(payload.events).toMatchObject([
			{
				type: 'sabr-request',
				rn: 17,
				bytes: 31,
				status: 200,
				outcome: 'backoff',
				attempt: 1,
				seenItags: Array.from({ length: 10 }, (_, index) => index + 140),
			},
			{ type: 'sabr-request', attempt: 2 },
		])
	})

	it('SABR instrumentation records nothing when disabled', () => {
		const sabr = new SabrDiagnostics()

		const request = shaka.net.NetworkingEngine.makeRequest(
			['sabr://segment'],
			shaka.net.NetworkingEngine.defaultRetryParameters(),
		)

		sabr.report({
			uri: 'invalid',
			request,
			outcome: 'error',
			metadata: { isSABR: true, timestamp: 1 },
		})

		expect(fetchSpy).not.toHaveBeenCalled()
		expect(beaconSpy).not.toHaveBeenCalled()
	})

	it('records the thrown SABR error message', async () => {
		const diagnostics = collector()
		const sabr = new SabrDiagnostics(diagnostics)

		const request = shaka.net.NetworkingEngine.makeRequest(
			['sabr://segment'],
			shaka.net.NetworkingEngine.defaultRetryParameters(),
		)

		sabr.report({
			uri: 'http://localhost/player/proxy',
			request,
			response: new Response(),
			metadata: { isSABR: true, timestamp: 1 },
			errorMessage: 'Empty response with no redirect information',
			outcome: 'error',
		})
		diagnostics.flush()

		const payload = await uploaded()

		expect(payload.events).toMatchObject([
			{
				type: 'sabr-request',
				outcome: 'error',
				message: 'Empty response',
			},
		])
	})

	it('flushes pending events on the sixty-second interval', async () => {
		const interval = spyOn(globalThis, 'setInterval')
		const diagnostics = collector()
		const callback = interval.mock.calls[0]?.[0]
		const delay = interval.mock.calls[0]?.[1]
		interval.mockRestore()
		diagnostics.record('retry')
		callback()
		const payload = await uploaded()

		expect(delay).toBe(60_000)
		expect(payload.events).toMatchObject([{ type: 'retry' }])
	})
})
