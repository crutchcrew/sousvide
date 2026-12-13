import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn, vi } from 'bun:test'

import { SabrStreamingAdapter } from 'googlevideo/sabr-streaming-adapter'

import { playbackFactory } from '#tests/factories/playback'

import { PlaybackDiagnostics } from './diagnostics'
import {
	EXPIRES,
	START,
	delayPlaybackResponse,
	expiringVod,
	loadingEngine,
	pending,
	setupEngineTests,
	shaka,
} from './engine-test-harness'
import { settleFetch, watchResponse } from './engine-ticket-test-harness'

const PLAYBACK = '/api/watch/abcdefghijk?parts=playback&protocol=dash'

const SEGMENT = '/player/proxy/videoplayback?id=video'

async function expiringEngine(playback = expiringVod(), diagnosticsEnabled = false) {
	const loaded = await loadingEngine(diagnosticsEnabled, playback)
	const { player, video, fetchPlayback } = loaded
	const { failureCallback } = player.getConfiguration().streaming
	const load = spyOn(player, 'load').mockClear()
	const play = spyOn(video, 'play').mockResolvedValue()

	fetchPlayback.mockClear()
	fetchPlayback.mockImplementation(
		Object.assign(async () => watchResponse({ playback }), { preconnect: fetch.preconnect }),
	)

	pending.push(() => {
		load.mockRestore()
		play.mockRestore()
	})

	function fail(path = SEGMENT, emitErrorEvent = false) {
		const error = new shaka.util.Error(
			shaka.util.Error.Severity.CRITICAL,
			shaka.util.Error.Category.NETWORK,
			shaka.util.Error.Code.BAD_HTTP_STATUS,
			path,
			403,
		)

		if (emitErrorEvent) {
			player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
		}

		failureCallback(error)
	}

	function resume() {
		Object.defineProperty(video, 'paused', { configurable: true, value: false })
		video.dispatchEvent(new Event('play'))
	}

	return { ...loaded, load, play, fail, resume }
}

describe('player engine stream URL expiry', () => {
	setupEngineTests()

	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(START * 1000)
	})

	afterEach(() => setSystemTime())

	it('reloads where the viewer is after a 403 on a paused VOD segment', async () => {
		const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
			// Capture recovery actions without scheduling diagnostics uploads.
		})

		pending.push(record.mockRestore.bind(record))

		const { video, fail, fetchPlayback, load, play, onError } = await expiringEngine(
			expiringVod(),
			true,
		)

		video.currentTime = 42
		Object.defineProperty(video, 'paused', { value: true })
		fail(SEGMENT, true)
		await settleFetch()
		vi.advanceTimersByTime(0)

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK])
		expect(load.mock.calls.map(([, start]) => start)).toEqual([42])
		expect(play).not.toHaveBeenCalled()
		expect(onError).not.toHaveBeenCalled()
		expect(record).toHaveBeenCalledWith('recovery', { action: 'url-expiry-reload' })
	})

	it.each([
		[-1, 1],
		[299, 1],
		[299, 0],
	] as const)(
		'reloads on play with %i seconds before expiry, with %i automatic plays',
		async (remaining, plays) => {
			const { video, resume, fail, fetchPlayback, load, play, onError } = await expiringEngine()
			const answerPlayback = delayPlaybackResponse(fetchPlayback)
			video.currentTime = 42
			// Sleep can move wall time without running any playback timers.
			setSystemTime((EXPIRES - remaining) * 1000)
			resume()
			await settleFetch()

			expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK])
			Object.defineProperty(video, 'paused', { configurable: true, value: plays === 0 })
			answerPlayback(watchResponse({ playback: expiringVod() }))
			await settleFetch()

			expect(load.mock.calls.map(([, start]) => start)).toEqual([42])
			expect(play).toHaveBeenCalledTimes(plays)

			fail()
			resume()
			await settleFetch()
			expect(fetchPlayback).toHaveBeenCalledTimes(1)
			expect(onError).toHaveBeenCalledWith('Playback failed (Shaka 1001)')
		},
	)

	it('does not reload on play while the URLs are fresh', async () => {
		const { resume, fetchPlayback } = await expiringEngine()
		setSystemTime((EXPIRES - 300) * 1000)
		resume()
		await settleFetch()
		expect(fetchPlayback).not.toHaveBeenCalled()
	})

	it('checks the current SABR URL after a context refresh', async () => {
		const onReload = spyOn(SabrStreamingAdapter.prototype, 'onReloadPlayerResponse')

		pending.push(onReload.mockRestore.bind(onReload))

		const { resume, fetchPlayback } = await expiringEngine(
			playbackFactory.build({
				mode: 'sabr',
				protocol: 'sabr',
				sources: ['sabr'],
				poTokenMinted: true,
				sabr: {
					streamingUrl: `https://example.googlevideo.com/videoplayback?expire=${EXPIRES}`,
					ustreamerConfig: '',
					formats: [],
					clientInfo: { osName: '', osVersion: '', clientName: 1, clientVersion: '1' },
				},
			}),
		)

		expect(onReload).toHaveBeenCalledTimes(1)
		const [[callback]] = onReload.mock.calls

		fetchPlayback.mockResolvedValueOnce(
			Response.json({
				streamingUrl: `https://example.googlevideo.com/videoplayback?expire=${EXPIRES + 3600}`,
				ustreamerConfig: '',
			}),
		)
		await callback({})
		setSystemTime(EXPIRES * 1000)
		resume()
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual(['/player/abcdefghijk/sabr'])
	})

	it('reloads at most once a minute for persistent 403s', async () => {
		const { fail, fetchPlayback, onError } = await expiringEngine()
		fail()
		await settleFetch()
		setSystemTime(START * 1000 + 59_999)
		fail()
		await settleFetch()

		expect(fetchPlayback).toHaveBeenCalledTimes(1)
		expect(onError.mock.calls).toEqual([['Playback failed (Shaka 1001)']])

		setSystemTime((START + 60) * 1000)
		fail()
		await settleFetch()
		expect(fetchPlayback).toHaveBeenCalledTimes(2)
	})

	it('exhausts streaming retries when reloaded media keeps returning 403', async () => {
		const { video, player, fail, fetchPlayback } = await expiringEngine()

		const retry = spyOn(player, 'retryStreaming').mockImplementation(() => {
			fail()

			return true
		})

		pending.push(retry.mockRestore.bind(retry))
		Object.defineProperty(video, 'paused', { value: false })
		fail()
		await settleFetch()
		fail()
		vi.advanceTimersByTime(60_000)
		await settleFetch()

		expect(fetchPlayback).toHaveBeenCalledTimes(2)

		fail()
		vi.advanceTimersByTime(120_000)
		await settleFetch()

		expect(retry).toHaveBeenCalledTimes(5)
		expect(fetchPlayback).toHaveBeenCalledTimes(2)
	})

	it('leaves live 403s to live recovery', async () => {
		const playback = playbackFactory.build({ mode: 'live', durationSecs: null })
		const { video, fail, fetchPlayback, load, onError } = await expiringEngine(playback)
		video.currentTime = 42
		fail(SEGMENT, true)
		await settleFetch()

		expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([PLAYBACK])
		expect(load.mock.calls.map(([, start]) => start)).toEqual([undefined])
		expect(onError).not.toHaveBeenCalled()
	})

	it('does not reload for a 403 on a non-media request', async () => {
		const { fail, fetchPlayback, onError } = await expiringEngine()
		fail('/player/abcdefghijk/license')
		await settleFetch()

		expect(fetchPlayback).not.toHaveBeenCalled()
		expect(onError).toHaveBeenCalledWith('Playback failed (Shaka 1001)')
	})

	it('does not reload during a newer load', async () => {
		const { engine, resume, fail, fetchPlayback } = await expiringEngine()
		const answerPlayback = delayPlaybackResponse(fetchPlayback)
		const loading = engine.load('lmnopqrstuv')

		try {
			setSystemTime(EXPIRES * 1000)
			resume()
			fail()
			await settleFetch()
			expect(fetchPlayback.mock.calls.map(([url]) => url)).toEqual([
				'/api/watch/lmnopqrstuv?parts=playback',
			])
		} finally {
			answerPlayback(watchResponse({ playback: playbackFactory.build({ videoId: 'lmnopqrstuv' }) }))
			await loading
		}
	})

	it('does not reload while the video has an AirPlay target', async () => {
		const { video, resume, fail, fetchPlayback } = await expiringEngine()
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
		setSystemTime(EXPIRES * 1000)
		resume()
		fail()
		await settleFetch()
		expect(fetchPlayback).not.toHaveBeenCalled()
	})

	it.each(['a newer load', 'dispose'])(
		'ignores a pending expiry reload after %s',
		async (action) => {
			const { engine, resume, fail, fetchPlayback, load, onError } = await expiringEngine()
			const answerPlayback = delayPlaybackResponse(fetchPlayback)
			fail()
			await settleFetch()

			try {
				if (action === 'dispose') {
					await engine.dispose()
					setSystemTime(EXPIRES * 1000)
					resume()
					fail()
				} else {
					const playback = playbackFactory.build({ videoId: 'lmnopqrstuv' })
					fetchPlayback.mockResolvedValueOnce(watchResponse({ playback }))
					await engine.load(playback.videoId, 13)
				}
			} finally {
				answerPlayback(watchResponse({ playback: expiringVod() }))
				await settleFetch()
			}

			expect(fetchPlayback).toHaveBeenCalledTimes(action === 'dispose' ? 1 : 2)
			expect(load.mock.calls.map(([, start]) => start)).toEqual(action === 'dispose' ? [] : [13])
			expect(onError).not.toHaveBeenCalled()
		},
	)
})
