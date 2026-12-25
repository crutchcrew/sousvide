import { beforeEach, describe, expect, it, spyOn, vi } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { PlaybackDiagnostics } from './diagnostics'
import { loadingEngine, pending, setupEngineTests, shaka } from './engine-test-harness'

async function failingEngine(paused = false, diagnosticsEnabled = false) {
	const loaded = await loadingEngine(diagnosticsEnabled)
	const { player, video } = loaded
	const retry = spyOn(player, 'retryStreaming').mockReturnValue(true)
	pending.push(() => {
		retry.mockRestore()
	})

	const error = new shaka.util.Error(
		shaka.util.Error.Severity.CRITICAL,
		shaka.util.Error.Category.NETWORK,
		shaka.util.Error.Code.HTTP_ERROR,
		'https://example.googlevideo.com/videoplayback',
	)

	function setPaused(value: boolean) {
		Object.defineProperty(video, 'paused', { configurable: true, value })
	}

	setPaused(paused)

	return {
		...loaded,
		retry,
		setPaused,
		fail: () => {
			player.getConfiguration().streaming.failureCallback(error)
		},
	}
}

describe('player engine streaming failures', () => {
	setupEngineTests()

	describe('visible streaming failures', () => {
		beforeEach(() => vi.useFakeTimers())

		it('does not retry while paused, including after a seek', async () => {
			const { video, retry, fail } = await failingEngine(true)
			fail()
			video.dispatchEvent(new Event('seeking'))
			vi.advanceTimersByTime(60_000)
			expect(retry).not.toHaveBeenCalled()
		})

		it('cancels a pending retry on pause and retries immediately on play', async () => {
			const { video, retry, fail, setPaused } = await failingEngine()
			fail()
			vi.advanceTimersByTime(1000)
			setPaused(true)
			video.dispatchEvent(new Event('pause'))
			vi.advanceTimersByTime(60_000)
			expect(retry).not.toHaveBeenCalled()
			setPaused(false)
			video.dispatchEvent(new Event('play'))
			expect(retry.mock.calls).toEqual([[0]])
			vi.advanceTimersByTime(60_000)
			expect(retry).toHaveBeenCalledTimes(1)
		})

		it('backs off through five attempts, then waits for the viewer to retry', async () => {
			const { video, retry, fail } = await failingEngine()

			for (const [attempt, delay] of [2000, 4000, 8000, 16_000, 30_000].entries()) {
				fail()
				fail()
				vi.advanceTimersByTime(delay - 1)
				expect(retry).toHaveBeenCalledTimes(attempt)
				vi.advanceTimersByTime(1)
				expect(retry).toHaveBeenLastCalledWith(0)
				expect(retry).toHaveBeenCalledTimes(attempt + 1)
			}

			fail()
			vi.advanceTimersByTime(120_000)
			expect(retry).toHaveBeenCalledTimes(5)
			video.dispatchEvent(new Event('seeking'))
			expect(retry).toHaveBeenCalledTimes(6)
			fail()
			vi.advanceTimersByTime(120_000)
			expect(retry).toHaveBeenCalledTimes(6)
		})

		it.each(['play', 'seeking'])(
			'retries immediately on %s and cancels the timer',
			async (event) => {
				const { video, retry, fail } = await failingEngine()
				fail()
				video.dispatchEvent(new Event(event))
				expect(retry.mock.calls).toEqual([[0]])
				vi.advanceTimersByTime(60_000)
				expect(retry).toHaveBeenCalledTimes(1)
			},
		)

		it('playing cancels a pending retry and resets the backoff', async () => {
			const { video, retry, fail } = await failingEngine()
			fail()
			vi.advanceTimersByTime(2000)
			fail()
			vi.advanceTimersByTime(4000)
			fail()
			video.dispatchEvent(new Event('playing'))
			vi.advanceTimersByTime(60_000)
			expect(retry).toHaveBeenCalledTimes(2)
			fail()
			vi.advanceTimersByTime(1999)
			expect(retry).toHaveBeenCalledTimes(2)
			vi.advanceTimersByTime(1)
			expect(retry).toHaveBeenCalledTimes(3)
		})

		it.each(['load', 'reload', 'dispose'])('clears the pending retry on %s', async (action) => {
			const { engine, retry, fail } = await failingEngine()
			fail()

			if (action === 'dispose') {
				await engine.dispose()
			} else {
				const loading =
					action === 'load' ? engine.load('lmnopqrstuv') : engine.switchProtocol('dash')

				pending.push(async () => {
					await loading
				})
			}

			vi.advanceTimersByTime(60_000)
			expect(retry).not.toHaveBeenCalled()
		})
	})

	describe('buffered streaming failures', () => {
		beforeEach(() => vi.useFakeTimers())

		it('waits five seconds before silently retrying and records the recovery', async () => {
			const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
				// Capture recovery without scheduling uploads.
			})

			pending.push(() => {
				record.mockRestore()
			})
			const { video, retry, fail } = await failingEngine(false, true)
			Object.defineProperty(video, 'buffered', {
				value: { length: 1, start: () => 0, end: () => 30 },
			})
			fail()
			fail()
			vi.advanceTimersByTime(4999)
			expect(retry).not.toHaveBeenCalled()
			vi.advanceTimersByTime(1)
			expect(retry.mock.calls).toEqual([[0]])
			expect(record).toHaveBeenCalledWith('recovery', { action: 'retryStreaming' })
		})

		it.each(['play', 'seeking'])(
			'cancels a scheduled silent retry on pause and resumes on %s',
			async (event) => {
				const { video, retry, fail, setPaused } = await failingEngine()
				Object.defineProperty(video, 'buffered', {
					value: { length: 1, start: () => 0, end: () => 30 },
				})
				fail()
				vi.advanceTimersByTime(1000)
				setPaused(true)
				video.dispatchEvent(new Event('pause'))
				vi.advanceTimersByTime(60_000)
				expect(retry).not.toHaveBeenCalled()
				setPaused(false)
				video.dispatchEvent(new Event(event))
				expect(retry.mock.calls).toEqual([[0]])
				vi.advanceTimersByTime(60_000)
				expect(retry).toHaveBeenCalledTimes(1)
			},
		)

		it.each(['play', 'seeking'])('defers a paused silent retry until %s', async (event) => {
			const { video, retry, fail, setPaused } = await failingEngine(true)
			Object.defineProperty(video, 'buffered', {
				value: { length: 1, start: () => 0, end: () => 30 },
			})
			fail()
			video.dispatchEvent(new Event('seeking'))
			vi.advanceTimersByTime(60_000)
			expect(retry).not.toHaveBeenCalled()
			setPaused(false)
			video.dispatchEvent(new Event(event))
			expect(retry.mock.calls).toEqual([[0]])
		})
	})

	it.each([false, true])(
		'keeps the position when a switch replaces a reload of an unloaded video (paused: %s)',
		async (paused) => {
			const playback = playbackFactory.build()
			const { engine, lookup, player, video } = await loadingEngine(false, playback)
			const element = { readyState: 4, currentTime: 42, paused }

			for (const key of ['readyState', 'currentTime', 'paused'] as const) {
				Object.defineProperty(video, key, { configurable: true, get: () => element[key] })
			}

			const play = spyOn(video, 'play').mockResolvedValue()
			const unloading = Promise.withResolvers<undefined>()
			const unloaded = Promise.withResolvers<undefined>()
			const load = spyOn(player, 'load')

			const unload = spyOn(player, 'unload').mockImplementationOnce(async () => {
				// As in a browser: the emptied element is paused at 0, without a pause event.
				Object.assign(element, { readyState: 0, currentTime: 0, paused: true })
				unloading.resolve()
				await unloaded.promise
			})

			pending.push(() => {
				play.mockRestore()
				unload.mockRestore()
			})
			lookup.mockResolvedValue(playback)

			const recovery = engine.switchProtocol('dash')
			await unloading.promise
			const switched = engine.switchProtocol('hls')
			unloaded.resolve()
			await Promise.all([recovery, switched])

			expect(load.mock.calls.at(-1)?.[1]).toBe(42)
			expect(play).toHaveBeenCalledTimes(paused ? 0 : 1)
		},
	)

	it.each([false, true])(
		'keeps the position when a switch replaces a reload that has metadata but has not started (paused: %s)',
		async (paused) => {
			const playback = playbackFactory.build()
			const { engine, lookup, player, video } = await loadingEngine(false, playback)
			const element = { readyState: 4, currentTime: 42, paused }

			for (const key of ['readyState', 'currentTime', 'paused'] as const) {
				Object.defineProperty(video, key, { configurable: true, get: () => element[key] })
			}

			const play = spyOn(video, 'play').mockResolvedValue()
			const loading = Promise.withResolvers<undefined>()
			const loaded = Promise.withResolvers<undefined>()

			const unload = spyOn(player, 'unload').mockImplementation(async () => {
				// As in a browser: the emptied element is paused at 0, without a pause event.
				Object.assign(element, { readyState: 0, currentTime: 0, paused: true })
			})

			const load = spyOn(player, 'load').mockImplementationOnce(async () => {
				// The new stream has metadata and sits at its start; load() has not resolved, so nothing plays it.
				Object.assign(element, { readyState: 1, currentTime: 0, paused: true })
				loading.resolve()
				await loaded.promise
			})

			pending.push(() => {
				play.mockRestore()
				unload.mockRestore()
				load.mockRestore()
			})
			lookup.mockResolvedValue(playback)

			const recovery = engine.switchProtocol('dash')
			await loading.promise
			const switched = engine.switchProtocol('hls')
			loaded.resolve()
			await Promise.all([recovery, switched])

			expect(load.mock.calls.at(-1)?.[1]).toBe(42)
			expect(play).toHaveBeenCalledTimes(paused ? 0 : 1)
		},
	)
})
