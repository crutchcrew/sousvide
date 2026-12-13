import { afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from 'bun:test'

import { EXPIRES, START, setupEngineTests } from './engine-test-harness'
import { PLAYBACK, settleFetch, watchResponse } from './engine-ticket-test-harness'
import { expiringEngine, runUrlExpiryRetries } from './engine-url-expiry-test-harness'

const LOAD_FAILED = 'Could not load the video. Try again.'

describe('player engine URL expiry lookup retries', () => {
	setupEngineTests()

	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(START * 1000)
	})

	afterEach(() => setSystemTime())

	it.each([
		['HTTP 503', async () => new Response(null, { status: 503 })],
		['HTTP 429', async () => new Response(null, { status: 429 })],
		[
			'network failure',
			async () => {
				throw new TypeError('Failed to fetch')
			},
		],
		[
			'timeout',
			async () => {
				throw new DOMException('Timed out', 'TimeoutError')
			},
		],
	] as const)('retries a lookup that failed with %s on play', async (_label, failLookup) => {
		const { video, resume, fetchPlayback, load, onStatus, onError, play } = await expiringEngine()
		fetchPlayback.mockImplementationOnce(
			Object.assign(failLookup, { preconnect: fetch.preconnect }),
		)
		setSystemTime(EXPIRES * 1000)
		resume()
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK])
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(onError).toHaveBeenLastCalledWith(LOAD_FAILED)
		expect(load).not.toHaveBeenCalled()

		video.currentTime = 42
		Object.defineProperty(video, 'paused', { configurable: true, value: true })
		vi.advanceTimersByTime(1999)
		await settleFetch()
		expect(fetchPlayback).toHaveBeenCalledTimes(1)
		vi.advanceTimersByTime(1)
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK, PLAYBACK])
		expect(load.mock.calls.map(([, start]) => start)).toEqual([42])
		expect(onStatus).toHaveBeenLastCalledWith('ready')
		expect(play).not.toHaveBeenCalled()

		vi.advanceTimersByTime(60_000)
		await settleFetch()
		expect(fetchPlayback).toHaveBeenCalledTimes(2)
	})

	it('stops after three retries when a media 403 is followed by persistent lookup failures', async () => {
		const { fail, fetchPlayback, load, onError, onStatus } = await expiringEngine()
		fetchPlayback.mockImplementation(
			Object.assign(async () => new Response(null, { status: 503 }), {
				preconnect: fetch.preconnect,
			}),
		)
		fail()
		await settleFetch()
		expect(fetchPlayback).toHaveBeenCalledTimes(1)

		await runUrlExpiryRetries()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual(
			Array.from({ length: 4 }, () => PLAYBACK),
		)
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(onError).toHaveBeenLastCalledWith(LOAD_FAILED)
		expect(load).not.toHaveBeenCalled()

		vi.advanceTimersByTime(120_000)
		await settleFetch()
		expect(fetchPlayback).toHaveBeenCalledTimes(4)
	})

	it.each([
		[
			'UNPLAYABLE',
			() =>
				watchResponse({
					playback: null,
					errors: { playback: { code: 'UNPLAYABLE', message: 'Unplayable' } },
				}),
			'Unplayable',
		],
		['HTTP 400', () => new Response(null, { status: 400 }), 'Invalid video ID'],
		['HTTP 403', () => new Response(null, { status: 403 }), LOAD_FAILED],
	] as const)('does not retry a lookup that failed with %s', async (_label, response, message) => {
		const { fail, fetchPlayback, onError } = await expiringEngine()
		fetchPlayback.mockResolvedValueOnce(response())
		fail()
		await settleFetch()
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK])
		expect(onError).toHaveBeenLastCalledWith(message)
	})

	it('cancels a pending retry when switching protocol', async () => {
		const { engine, fail, fetchPlayback, onStatus } = await expiringEngine()
		fetchPlayback.mockResolvedValueOnce(new Response(null, { status: 503 }))
		fail()
		await settleFetch()
		await engine.switchProtocol('hls')
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([
			PLAYBACK,
			'/api/watch/abcdefghijk?parts=playback&protocol=hls',
		])
		expect(onStatus).toHaveBeenLastCalledWith('ready')
	})

	it('cancels a pending retry on disposal', async () => {
		const { engine, fail, fetchPlayback } = await expiringEngine()
		fetchPlayback.mockResolvedValueOnce(new Response(null, { status: 503 }))
		fail()
		await settleFetch()
		await engine.dispose()
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK])
	})

	it('stands down if AirPlay takes over before the retry', async () => {
		const { video, fail, fetchPlayback } = await expiringEngine()
		fetchPlayback.mockResolvedValueOnce(new Response(null, { status: 503 }))
		fail()
		await settleFetch()
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK])
	})

	it('can retry again during a later expiry recovery after a successful retry', async () => {
		const { fail, fetchPlayback, load, onStatus } = await expiringEngine()

		async function recover() {
			fetchPlayback
				.mockResolvedValueOnce(new Response(null, { status: 503 }))
				.mockResolvedValueOnce(new Response(null, { status: 503 }))
				.mockResolvedValueOnce(new Response(null, { status: 503 }))
			fail()
			await settleFetch()
			await runUrlExpiryRetries()
		}

		await recover()
		expect(onStatus).toHaveBeenLastCalledWith('ready')
		vi.advanceTimersByTime(60_000)
		await recover()

		expect(fetchPlayback).toHaveBeenCalledTimes(8)
		expect(load).toHaveBeenCalledTimes(2)
		expect(onStatus).toHaveBeenLastCalledWith('ready')
	})

	it('does not retry a 503 from a normal load', async () => {
		const { engine, fetchPlayback, onStatus } = await expiringEngine()
		fetchPlayback.mockResolvedValueOnce(new Response(null, { status: 503 }))
		await engine.load('lmnopqrstuv')
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([
			'/api/watch/lmnopqrstuv?parts=playback',
		])
		expect(onStatus).toHaveBeenLastCalledWith('error')
	})
})
