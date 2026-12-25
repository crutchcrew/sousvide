import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn, vi } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { PlaybackDiagnostics } from './diagnostics'
import { DASH_LOOKUP, delayPlaybackResponse, lookups } from './engine-backend-test-harness'
import { attestationStallError } from './engine-sabr-attestation-test-harness'
import { pending, setupEngineTests, settleFetch, shaka } from './engine-test-harness'
import {
	EXPIRES,
	START,
	VOD_SEGMENT,
	expiringEngine,
	expiringVod,
	runUrlExpiryRetries,
} from './engine-url-expiry-test-harness'

function directVod() {
	return playbackFactory.build({ ...expiringVod(), sources: ['dash', 'sabr'] })
}

function sabrVod() {
	return playbackFactory.build({
		mode: 'sabr',
		protocol: 'sabr',
		sources: ['dash', 'sabr'],
		poTokenMinted: true,
		sabr: {
			streamingUrl: 'https://example.googlevideo.com/videoplayback',
			ustreamerConfig: '',
			formats: [],
			clientInfo: { osName: '', osVersion: '', clientName: 1, clientVersion: '1' },
		},
	})
}

describe('player engine direct media forbidden recovery', () => {
	setupEngineTests()

	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(START * 1000)
	})

	afterEach(() => {
		setSystemTime()
	})

	it.each([true, false])('switches to SABR immediately with paused=%s', async (paused) => {
		const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
			// Capture diagnostics without scheduling uploads.
		})

		pending.push(record.mockRestore.bind(record))

		const { video, fail, lookup, load, play, onError } = await expiringEngine(directVod(), true)
		lookup.mockResolvedValue(sabrVod())
		video.currentTime = 59.907
		Object.defineProperty(video, 'paused', { configurable: true, value: paused })
		fail(VOD_SEGMENT, true)
		await settleFetch()

		expect(lookups(lookup)).toEqual([['abcdefghijk', 'sabr']])
		expect(load.mock.calls.map(([, start]) => start)).toEqual([59.907])
		expect(play).toHaveBeenCalledTimes(paused ? 0 : 1)
		expect(onError).not.toHaveBeenCalled()
		expect(record).toHaveBeenCalledWith('recovery', { action: 'forbidden-sabr-reload' })
	})

	it('keeps a pause made while the SABR lookup is pending', async () => {
		const { video, fail, lookup, load, play } = await expiringEngine(directVod())
		const answerPlayback = delayPlaybackResponse(lookup)
		Object.defineProperty(video, 'paused', { configurable: true, value: false })
		fail()
		await settleFetch()

		expect(lookups(lookup)).toEqual([['abcdefghijk', 'sabr']])
		expect(load).not.toHaveBeenCalled()
		Object.defineProperty(video, 'paused', { configurable: true, value: true })
		answerPlayback(sabrVod())
		await settleFetch()

		expect(load).toHaveBeenCalledTimes(1)
		expect(play).not.toHaveBeenCalled()
	})

	it.each([true, false])(
		'retries direct fallback answers until the last attempt, ending on SABR=%s',
		async (sabr) => {
			const { fail, lookup, load, onStatus } = await expiringEngine(directVod())
			lookup
				.mockResolvedValueOnce(directVod())
				.mockResolvedValueOnce(directVod())
				.mockResolvedValueOnce(directVod())
				.mockResolvedValue(sabr ? sabrVod() : directVod())
			fail()
			await settleFetch()

			expect(load).not.toHaveBeenCalled()
			vi.advanceTimersByTime(2000)
			await settleFetch()
			expect(load).not.toHaveBeenCalled()
			vi.advanceTimersByTime(5000)
			await settleFetch()
			expect(load).not.toHaveBeenCalled()
			vi.advanceTimersByTime(15_000)
			await settleFetch()

			expect(lookups(lookup)).toEqual(Array.from({ length: 4 }, () => ['abcdefghijk', 'sabr']))
			expect(load).toHaveBeenCalledTimes(1)
			expect(onStatus).toHaveBeenLastCalledWith('ready')
			expect(onStatus).not.toHaveBeenCalledWith('error')
		},
	)

	it.each([true, false])(
		'retries failed SABR lookups at most three times with eventual success=%s',
		async (succeeds) => {
			const { fail, lookup, load, onStatus } = await expiringEngine(directVod())
			const failure = new Error('The watch document answered 503')
			lookup
				.mockRejectedValueOnce(failure)
				.mockRejectedValueOnce(failure)
				.mockRejectedValueOnce(failure)

			if (succeeds) {
				lookup.mockResolvedValue(sabrVod())
			} else {
				lookup.mockRejectedValue(failure)
			}

			fail()
			await settleFetch()
			expect(lookups(lookup)).toEqual([['abcdefghijk', 'sabr']])
			expect(load).not.toHaveBeenCalled()
			await runUrlExpiryRetries()

			expect(lookups(lookup)).toEqual(Array.from({ length: 4 }, () => ['abcdefghijk', 'sabr']))
			expect(load).toHaveBeenCalledTimes(succeeds ? 1 : 0)
			expect(onStatus).toHaveBeenLastCalledWith(succeeds ? 'ready' : 'error')

			vi.advanceTimersByTime(60_000)
			await settleFetch()
			expect(lookup).toHaveBeenCalledTimes(4)
		},
	)

	it('keeps DASH after the SABR cold-start watchdog fallback when expired media returns 403', async () => {
		const { video, player, fail, lookup, onError } = await expiringEngine({
			...sabrVod(),
			poTokenMinted: false,
		})

		lookup.mockResolvedValue(directVod())
		Object.defineProperty(video, 'paused', { configurable: true, value: false })
		const buffering = new shaka.util.FakeEvent('buffering')
		Object.defineProperty(buffering, 'buffering', { value: true })
		player.dispatchEvent(buffering)
		vi.advanceTimersByTime(15_000)
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP])
		setSystemTime((EXPIRES + 1) * 1000)
		fail()
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP, DASH_LOOKUP])
		expect(onError).not.toHaveBeenCalled()
	})

	it('stops with the reason when YouTube refuses the SABR session and then fresh DASH media', async () => {
		const { player, video, fail, lookup, onError, onStatus } = await expiringEngine(sabrVod())
		lookup.mockResolvedValue(directVod())
		Object.defineProperty(video, 'paused', { configurable: true, value: false })
		player.getConfiguration().streaming.failureCallback(attestationStallError())
		await settleFetch()
		expect(lookups(lookup)).toEqual([DASH_LOOKUP])

		// Shaka's own retries of a refused segment take longer than the reload cooldown.
		vi.advanceTimersByTime(120_000)
		setSystemTime((START + 120) * 1000)
		fail(VOD_SEGMENT, true)
		await settleFetch()

		expect(lookup).toHaveBeenCalledTimes(1)
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(onError.mock.calls).toEqual([
			["YouTube stopped this stream because the server couldn't verify itself. Try again later."],
		])
	})

	it('gives the reason when YouTube refuses the DASH index during the fallback load', async () => {
		const { player, load, lookup, onError } = await expiringEngine(sabrVod())
		lookup.mockResolvedValue(directVod())
		load.mockRejectedValueOnce(
			new shaka.util.Error(
				shaka.util.Error.Severity.CRITICAL,
				shaka.util.Error.Category.NETWORK,
				shaka.util.Error.Code.BAD_HTTP_STATUS,
				VOD_SEGMENT,
				403,
			),
		)
		player.getConfiguration().streaming.failureCallback(attestationStallError())
		await settleFetch()

		expect(onError.mock.calls).toEqual([
			["YouTube stopped this stream because the server couldn't verify itself. Try again later."],
		])
	})

	it('asks Shaka to retry DASH media 403s unless YouTube refused the SABR session', async () => {
		const { player, lookup } = await expiringEngine(sabrVod())
		lookup.mockResolvedValue(directVod())

		function retried(): boolean {
			const error = new shaka.util.Error(
				shaka.util.Error.Severity.RECOVERABLE,
				shaka.util.Error.Category.NETWORK,
				shaka.util.Error.Code.BAD_HTTP_STATUS,
				VOD_SEGMENT,
				403,
			)

			const event = new shaka.util.FakeEvent('retry', new Map([['error', error]]))
			Object.assign(event, { cancelable: true })

			player.getNetworkingEngine()?.dispatchEvent(event)

			return !event.defaultPrevented
		}

		expect(retried()).toBe(true)
		player.getConfiguration().streaming.failureCallback(attestationStallError())
		await settleFetch()
		const variants = spyOn(player, 'getVariantTracks').mockReturnValue([])
		pending.push(variants.mockRestore.bind(variants))
		// Configure() before Shaka has picked a variant breaks the load.
		expect(retried()).toBe(false)
		expect(player.getConfiguration().streaming.maxDisabledTime).toBeGreaterThan(0)
		// Expired URLs are worth a reload, so their 403s keep the usual handling.
		setSystemTime((EXPIRES + 1) * 1000)
		expect(retried()).toBe(true)
	})

	it('keeps the switch budget across same-video reloads and resets it for a new video', async () => {
		const playback = directVod()
		const { engine, fail, lookup, onError } = await expiringEngine(playback)
		lookup.mockResolvedValueOnce(sabrVod())
		fail()
		await settleFetch()

		await engine.switchProtocol('dash')
		setSystemTime((START + 60) * 1000)
		fail()
		await settleFetch()

		expect(lookups(lookup)).toEqual([['abcdefghijk', 'sabr'], DASH_LOOKUP, DASH_LOOKUP])
		expect(onError).not.toHaveBeenCalled()

		lookup.mockResolvedValue({ ...playback, videoId: 'lmnopqrstuv' })
		await engine.load('lmnopqrstuv')
		fail()
		await settleFetch()

		expect(lookups(lookup).slice(-2)).toEqual([
			['lmnopqrstuv', undefined],
			['lmnopqrstuv', 'sabr'],
		])
	})
})
