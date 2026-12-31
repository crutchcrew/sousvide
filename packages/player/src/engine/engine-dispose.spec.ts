import { beforeAll, describe, expect, it, spyOn, vi } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { fakeBackend } from './engine-backend-test-harness'
import { loadingEngine, pending, settleFetch, setupEngineTests, shaka } from './engine-test-harness'

/* The next video's engine takes over the same element. */
describe('player engine disposal', () => {
	// Before the harness imports the engine, which reads it once.
	beforeAll(() => {
		Object.defineProperty(navigator, 'vendor', {
			configurable: true,
			value: 'Apple Computer, Inc.',
		})
	})
	setupEngineTests()

	it('gives the element back when disposed while still attaching', async () => {
		const { Player } = await import('./engine')
		const attached = Promise.withResolvers<null>()
		const attach = spyOn(shaka.Player.prototype, 'attach').mockReturnValueOnce(attached.promise)
		const destroy = spyOn(shaka.Player.prototype, 'destroy')
		const engine = new Player(document.createElement('video'), fakeBackend())
		const loading = engine.load('abcdefghijk')
		const disposed = engine.dispose()

		expect(attach).toHaveBeenCalledTimes(1)
		await Promise.resolve()
		expect(destroy).not.toHaveBeenCalled()

		attached.resolve(null)
		await Promise.all([loading, disposed])
		expect(destroy).toHaveBeenCalledTimes(1)
		destroy.mockRestore()
	})

	it('unloads the stream a receiver was playing', async () => {
		const { engine, video, finishLoad } = await loadingEngine()
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
		await finishLoad(playbackFactory.build({ airplay: { url: 'http://localhost/master.m3u8' } }))
		expect(video.getAttribute('src')).toBe('http://localhost/master.m3u8')
		const unloaded = spyOn(video, 'load')

		await engine.dispose()

		expect(video.hasAttribute('src')).toBe(false)
		expect(unloaded).toHaveBeenCalledTimes(1)
	})

	it('destroys the Shaka player and stops its timers when unloading fails', async () => {
		const { engine, video } = await loadingEngine(false, playbackFactory.build())
		const destroy = spyOn(shaka.Player.prototype, 'destroy')

		// Once: Shaka's own `destroy` unloads again.
		const unload = spyOn(shaka.Player.prototype, 'unload').mockRejectedValueOnce(
			new Error('unload'),
		)

		const stopped = spyOn(globalThis, 'clearInterval')
		pending.push(() => {
			for (const spy of [destroy, unload, stopped]) {
				spy.mockRestore()
			}
		})

		await engine.dispose()

		expect(destroy).toHaveBeenCalledTimes(1)
		expect(stopped).toHaveBeenCalled()
		expect(video.hasAttribute('src')).toBe(false)
	})

	it.each([
		['where the viewer left it', { length: 600, saved: 120, start: 120 }],
		['over once a short one was watched to its end', { length: 4.337, saved: 4, start: 0 }],
	])('starts the next video on the receiver, %s', async (_name, { length, saved, start }) => {
		const { Player } = await import('./engine')
		const video = document.createElement('video')
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
		const play = spyOn(video, 'play').mockResolvedValue()
		const backend = fakeBackend()
		backend.playback.mockResolvedValue(
			playbackFactory.build({ durationSecs: length, airplay: { url: 'http://localhost/b.m3u8' } }),
		)

		const engine = new Player(video, backend, {}, undefined, {
			local: false,
			resume: { videoId: 'abcdefghijk', seconds: saved },
		})

		await engine.load('abcdefghijk')
		// The start on the receiver still plays the video.
		expect(engine.loading).toBe(true)
		video.dispatchEvent(new Event('loadedmetadata'))

		expect(engine.loading).toBe(false)
		expect(video.getAttribute('src')).toBe('http://localhost/b.m3u8')
		expect(video.currentTime).toBe(start)
		expect(play).toHaveBeenCalledTimes(1)
		await engine.dispose()
	})

	it('is no longer loading when AirPlay, picked during the load, fails to start', async () => {
		const { engine, video, onTracks, finishLoad } = await loadingEngine()
		// Shaka has the stream, and the load isn't over.
		onTracks.mockImplementationOnce(() => {
			Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
			video.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged'))
		})
		await finishLoad(playbackFactory.build({ airplay: { url: 'http://localhost/master.m3u8' } }))
		expect(video.getAttribute('src')).toBe('http://localhost/master.m3u8')
		expect(engine.loading).toBe(true)

		video.dispatchEvent(new Event('error'))
		expect(engine.loading).toBe(false)
	})

	it.each([
		['plays here', false, 1],
		['stays paused after a stop for good', true, 0],
	])('%s when a receiver that failed to start leaves', async (_name, stopped, plays) => {
		const { engine, video, lookup, finishLoad } = await loadingEngine()
		const play = spyOn(video, 'play').mockResolvedValue()
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', {
			configurable: true,
			value: true,
		})
		await finishLoad(playbackFactory.build({ airplay: { url: 'http://localhost/master.m3u8' } }))
		Object.defineProperty(video, 'readyState', { configurable: true, value: 0 })
		video.dispatchEvent(new Event('error'))

		if (stopped) {
			engine.stayPaused()
		}

		vi.useFakeTimers()
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: false })
		video.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged'))
		vi.advanceTimersByTime(10_000)
		vi.useRealTimers()
		await settleFetch()

		expect(lookup).toHaveBeenCalledTimes(2)
		expect(engine.loading).toBe(false)
		expect(play).toHaveBeenCalledTimes(plays)
	})

	it.each([
		['behind the edge', -30, 170],
		['at the start of a window shorter than the offset', -500, 100],
		['at the edge without an offset', undefined, 0],
	])('starts a live stream on the receiver %s', async (_place, startTime, expected) => {
		const { Player } = await import('./engine')
		const video = document.createElement('video')
		Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: true })
		spyOn(video, 'play').mockResolvedValue()
		const seekable = { length: 0, start: () => 100, end: () => 200 }
		Object.defineProperty(video, 'seekable', { value: seekable })
		const backend = fakeBackend()
		backend.playback.mockResolvedValue(
			playbackFactory.build({
				mode: 'live',
				durationSecs: null,
				airplay: { url: 'http://localhost/live.m3u8' },
			}),
		)
		const engine = new Player(video, backend)

		await engine.load('abcdefghijk', startTime)
		video.dispatchEvent(new Event('loadedmetadata'))
		expect(video.currentTime).toBe(0)

		// The window can be known only after the metadata.
		seekable.length = 1
		video.dispatchEvent(new Event('progress'))
		expect(video.currentTime).toBe(expected)

		// Once: from here on the viewer decides.
		video.currentTime = 150
		video.dispatchEvent(new Event('progress'))
		expect(video.currentTime).toBe(150)
		await engine.dispose()
	})
})
