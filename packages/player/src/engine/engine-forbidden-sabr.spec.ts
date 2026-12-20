import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn, vi } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { PlaybackDiagnostics } from './diagnostics'
import { DASH_LOOKUP, delayPlaybackResponse, lookups } from './engine-backend-test-harness'
import { pending, setupEngineTests, settleFetch, shaka } from './engine-test-harness'
import {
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

	afterEach(() => setSystemTime())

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

	it('keeps DASH after the SABR cold-start watchdog fallback when media returns 403', async () => {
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
		fail()
		await settleFetch()

		expect(lookups(lookup)).toEqual([DASH_LOOKUP, DASH_LOOKUP])
		expect(onError).not.toHaveBeenCalled()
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
