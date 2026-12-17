import { afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from 'bun:test'

import { LOAD_FAILED, PlayerError } from '@sousvide/player/errors'

import { DASH_LOOKUP, lookups } from './engine-backend-test-harness'
import { EXPIRES, START, setupEngineTests } from './engine-test-harness'
import { settleFetch } from './engine-ticket-test-harness'
import { expiringEngine, runUrlExpiryRetries } from './engine-url-expiry-test-harness'

describe('player engine URL expiry lookup retries', () => {
	setupEngineTests()

	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(START * 1000)
	})

	afterEach(() => setSystemTime())

	it.each([
		['a server error', new Error('The watch document answered 503')],
		['a network failure', new TypeError('Failed to fetch')],
		['a timeout', new DOMException('Timed out', 'TimeoutError')],
	] as const)('retries a lookup that failed with %s on play', async (_label, failure) => {
		const { video, resume, lookup, load, onStatus, onError, play } = await expiringEngine()
		lookup.mockRejectedValueOnce(failure)
		setSystemTime(EXPIRES * 1000)
		resume()
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP])
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(onError).toHaveBeenLastCalledWith(LOAD_FAILED)
		expect(load).not.toHaveBeenCalled()

		video.currentTime = 42
		Object.defineProperty(video, 'paused', { configurable: true, value: true })
		vi.advanceTimersByTime(1999)
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(1)
		vi.advanceTimersByTime(1)
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP, DASH_LOOKUP])
		expect(load.mock.calls.map(([, start]) => start)).toEqual([42])
		expect(onStatus).toHaveBeenLastCalledWith('ready')
		expect(play).not.toHaveBeenCalled()

		vi.advanceTimersByTime(60_000)
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(2)
	})

	it('stops after three retries when a media 403 is followed by persistent lookup failures', async () => {
		const { fail, lookup, load, onError, onStatus } = await expiringEngine()
		lookup.mockRejectedValue(new Error('The watch document answered 503'))
		fail()
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(1)

		await runUrlExpiryRetries()

		expect(lookups(lookup)).toEqual(Array.from({ length: 4 }, () => DASH_LOOKUP))
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(onError).toHaveBeenLastCalledWith(LOAD_FAILED)
		expect(load).not.toHaveBeenCalled()

		vi.advanceTimersByTime(120_000)
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(4)
	})

	it.each(['Unplayable', 'Invalid video ID', LOAD_FAILED])(
		'does not retry a lookup refused with "%s"',
		async (message) => {
			const { fail, lookup, onError } = await expiringEngine()
			lookup.mockRejectedValueOnce(new PlayerError(message))
			fail()
			await settleFetch()
			vi.advanceTimersByTime(60_000)
			await settleFetch()

			expect(lookups(lookup)).toEqual([DASH_LOOKUP])
			expect(onError).toHaveBeenLastCalledWith(message)
		},
	)

	it('cancels a pending retry when switching protocol', async () => {
		const { engine, fail, lookup, onStatus } = await expiringEngine()
		lookup.mockRejectedValueOnce(new Error('The watch document answered 503'))
		fail()
		await settleFetch()
		await engine.switchProtocol('hls')
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP, ['abcdefghijk', 'hls']])
		expect(onStatus).toHaveBeenLastCalledWith('ready')
	})

	it('cancels a pending retry on disposal', async () => {
		const { engine, fail, lookup } = await expiringEngine()
		lookup.mockRejectedValueOnce(new Error('The watch document answered 503'))
		fail()
		await settleFetch()
		await engine.dispose()
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP])
	})

	it('stands down if AirPlay takes over before the retry', async () => {
		const { video, fail, lookup } = await expiringEngine()
		lookup.mockRejectedValueOnce(new Error('The watch document answered 503'))
		fail()
		await settleFetch()
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP])
	})

	it('can retry again during a later expiry recovery after a successful retry', async () => {
		const { fail, lookup, load, onStatus } = await expiringEngine()

		async function recover() {
			lookup
				.mockRejectedValueOnce(new Error('The watch document answered 503'))
				.mockRejectedValueOnce(new Error('The watch document answered 503'))
				.mockRejectedValueOnce(new Error('The watch document answered 503'))
			fail()
			await settleFetch()
			await runUrlExpiryRetries()
		}

		await recover()
		expect(onStatus).toHaveBeenLastCalledWith('ready')
		vi.advanceTimersByTime(60_000)
		await recover()

		expect(lookup).toHaveBeenCalledTimes(8)
		expect(load).toHaveBeenCalledTimes(2)
		expect(onStatus).toHaveBeenLastCalledWith('ready')
	})

	it('does not retry a 503 from a normal load', async () => {
		const { engine, lookup, onStatus } = await expiringEngine()
		lookup.mockRejectedValueOnce(new Error('The watch document answered 503'))
		await engine.load('lmnopqrstuv')
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(lookups(lookup)).toEqual([['lmnopqrstuv', undefined]])
		expect(onStatus).toHaveBeenLastCalledWith('error')
	})
})
