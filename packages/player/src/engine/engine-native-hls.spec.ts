import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn, vi } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { HLS_UNSUPPORTED, LOAD_FAILED, PlayerError, SESSION_EXPIRED } from '../errors'
import type { Playback } from '../playback'
import { lookups } from './engine-backend-test-harness'
import { loadingEngine, pending, setupEngineTests, settleFetch, shaka } from './engine-test-harness'

const START = 1_800_000_000

const EXPIRES = START + 6 * 60 * 60

const REFRESH_MS = (6 * 60 - 5) * 60_000

function master(expires = EXPIRES): string {
	return `/player/abcdefghijk/airplay/${expires}/signature/master.m3u8?u=upstream`
}

function hlsPlayback(mode: 'live' | 'post-live' | 'direct' = 'live', expires = EXPIRES): Playback {
	return playbackFactory.build({
		mode,
		protocol: 'hls',
		sources: ['hls'],
		manifest: {
			kind: 'url',
			url: 'https://manifest.googlevideo.com/api/manifest/hls_variant/id/abcdefghijk',
			format: 'hls',
		},
		durationSecs: mode === 'direct' ? 600 : null,
		airplay: { url: master(expires) },
	})
}

/** Loads `playback` in a browser that answers `canPlay` for HLS. */
async function hlsEngine(playback: Playback, canPlay: CanPlayTypeResult = 'maybe') {
	const loaded = await loadingEngine()
	const { video, player, lookup, finishLoad } = loaded
	video.canPlayType = () => canPlay
	const play = spyOn(video, 'play').mockResolvedValue()
	pending.push(() => {
		play.mockRestore()
	})
	await finishLoad(playback)
	// The harness's own mock, with the call `finishLoad` may have made.
	const load = spyOn(player, 'load')
	pending.push(() => {
		load.mockRestore()
	})
	lookup.mockClear()

	/** The stream's window, as a live playlist moves it. */
	function setSeekable(start: number, end: number) {
		Object.defineProperty(video, 'seekable', {
			configurable: true,
			value: { length: 1, start: () => start, end: () => end },
		})
	}

	function setPaused(paused: boolean) {
		Object.defineProperty(video, 'paused', { configurable: true, value: paused })
	}

	return { ...loaded, load, play, setSeekable, setPaused }
}

describe('player engine native HLS', () => {
	setupEngineTests()

	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(START * 1000)
	})

	afterEach(() => setSystemTime())

	it.each(['live', 'post-live'] as const)('plays a %s stream without Shaka', async (mode) => {
		const { engine, video, load, play, onError, onStatus } = await hlsEngine(hlsPlayback(mode))

		expect(video.src).toBe(`http://localhost${master()}`)
		expect(load).not.toHaveBeenCalled()
		expect(engine.qualityLevels()).toEqual([])

		video.dispatchEvent(new Event('loadedmetadata'))
		expect(play).toHaveBeenCalledTimes(1)
		video.dispatchEvent(new Event('waiting'))
		video.dispatchEvent(new Event('canplay'))
		expect(onStatus.mock.calls.flat().slice(-3)).toEqual(['ready', 'buffering', 'ready'])
		expect(onError).not.toHaveBeenCalled()
	})

	it('explains a live stream the browser cannot play, once', async () => {
		const { video, load, lookup, onError, onStatus } = await hlsEngine(hlsPlayback(), '')

		vi.advanceTimersByTime(6 * 60 * 60_000)
		await settleFetch()

		expect(onError.mock.calls).toEqual([[HLS_UNSUPPORTED]])
		expect(onStatus).toHaveBeenLastCalledWith('error')
		expect(load).not.toHaveBeenCalled()
		expect(video.getAttribute('src')).toBeNull()
		expect(lookup).not.toHaveBeenCalled()
	})

	it.each([
		['recorded HLS', hlsPlayback('direct'), 'maybe'],
		['the HLS of an ended stream without native support', hlsPlayback('post-live'), ''],
		['DASH with native support', playbackFactory.build({ airplay: { url: master() } }), 'maybe'],
	] as const)('leaves %s to Shaka', async (_name, playback, canPlay) => {
		const { video, load, onError } = await hlsEngine(playback, canPlay)

		expect(load).toHaveBeenCalledTimes(1)
		expect(video.getAttribute('src')).toBeNull()
		expect(onError).not.toHaveBeenCalled()
	})

	it('seeks an ended stream to the start time once its metadata is in', async () => {
		const { engine, video, lookup } = await hlsEngine(hlsPlayback('post-live'))
		lookup.mockResolvedValue(hlsPlayback('post-live'))
		await engine.load('abcdefghijk', 42)
		expect(video.currentTime).toBe(0)
		video.dispatchEvent(new Event('loadedmetadata'))
		expect(video.currentTime).toBe(42)
	})

	it('reloads a live stream before its URL expires, as far behind the edge and still paused', async () => {
		const { engine, video, lookup, play, setSeekable, setPaused } = await hlsEngine(hlsPlayback())
		setSeekable(100, 1000)
		expect(engine.seekRange()).toEqual({ start: 100, end: 1000 })
		video.currentTime = 700
		setPaused(true)
		lookup.mockResolvedValue(hlsPlayback('live', EXPIRES + 3600))

		vi.advanceTimersByTime(REFRESH_MS - 1)
		expect(lookup).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		await settleFetch()

		expect(lookups(lookup)).toEqual([['abcdefghijk', 'hls']])
		expect(video.src).toBe(`http://localhost${master(EXPIRES + 3600)}`)
		setSeekable(200, 1100)
		video.dispatchEvent(new Event('loadedmetadata'))
		video.dispatchEvent(new Event('canplay'))
		expect(video.currentTime).toBe(800)
		expect(play).not.toHaveBeenCalled()
	})

	it('tries a failed refresh again, and keeps a pause made in between', async () => {
		const { video, lookup, play, setPaused } = await hlsEngine(hlsPlayback())
		video.dispatchEvent(new Event('loadedmetadata'))
		play.mockClear()
		setPaused(false)
		lookup.mockRejectedValueOnce(new Error('offline'))
		lookup.mockResolvedValue(hlsPlayback('live', EXPIRES + 3600))

		vi.advanceTimersByTime(REFRESH_MS)
		await settleFetch()
		expect(video.src).toBe(`http://localhost${master()}`)
		setPaused(true)
		vi.advanceTimersByTime(60_000)
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(2)
		expect(video.src).toBe(`http://localhost${master(EXPIRES + 3600)}`)
		video.dispatchEvent(new Event('loadedmetadata'))
		expect(play).not.toHaveBeenCalled()
	})

	it('keeps the distance and plays on when a switch replaces a native load without metadata', async () => {
		const { engine, video, lookup, load, play, setSeekable, setPaused } =
			await hlsEngine(hlsPlayback())

		video.dispatchEvent(new Event('loadedmetadata'))
		setSeekable(100, 1000)
		video.currentTime = 700
		setPaused(false)
		// A pause the viewer has since ended.
		video.dispatchEvent(new Event('pause'))
		lookup.mockResolvedValue(hlsPlayback('live', EXPIRES + 3600))
		await engine.switchProtocol('hls')

		// As in a browser: the element is paused at 0 until the new metadata is in.
		Object.defineProperty(video, 'readyState', { configurable: true, value: 0 })
		video.currentTime = 0
		setPaused(true)
		play.mockClear()
		lookup.mockResolvedValue(playbackFactory.build({ mode: 'live' }))
		await engine.switchProtocol('dash')

		expect(load.mock.calls.at(-1)?.[1]).toBe(-300)
		expect(play).toHaveBeenCalledTimes(1)
	})

	it('plays the next video when a switch replaces its load over a paused native stream', async () => {
		const { engine, video, lookup, play, setPaused } = await hlsEngine(hlsPlayback())
		video.dispatchEvent(new Event('loadedmetadata'))
		setPaused(true)
		play.mockClear()
		lookup.mockReturnValueOnce(Promise.withResolvers<Playback>().promise)
		const next = playbackFactory.build({ videoId: 'lmnopqrstuv' })
		lookup.mockResolvedValue(next)

		// oxlint-disable-next-line eslint/no-void -- Its lookup never answers.
		void engine.load('lmnopqrstuv')
		await settleFetch()
		await engine.switchProtocol('dash')

		expect(play).toHaveBeenCalledTimes(1)
	})

	it('fails a live load that has no master, without Shaka', async () => {
		const { load, onError } = await hlsEngine({ ...hlsPlayback(), airplay: null })

		expect(load).not.toHaveBeenCalled()
		expect(onError.mock.calls).toEqual([[LOAD_FAILED]])
	})

	it('stops trying once the lookup is refused', async () => {
		const { lookup, onError } = await hlsEngine(hlsPlayback())
		lookup.mockRejectedValue(new PlayerError(SESSION_EXPIRED))

		vi.advanceTimersByTime(REFRESH_MS)
		await settleFetch()
		vi.advanceTimersByTime(10 * 60_000)
		await settleFetch()
		expect(lookup).toHaveBeenCalledTimes(1)
		expect(onError.mock.calls).toEqual([[SESSION_EXPIRED]])
	})

	it('reloads a live stream a minute after the element fails, and plays it again', async () => {
		const { video, player, lookup, play, onError, setPaused } = await hlsEngine(hlsPlayback())
		lookup.mockResolvedValue(hlsPlayback('live', EXPIRES + 3600))
		setPaused(true)
		// Happy DOM has no MediaError.
		Object.assign(globalThis, { MediaError: { MEDIA_ERR_ABORTED: 1 } })
		pending.push(() => {
			Reflect.deleteProperty(globalThis, 'MediaError')
		})
		Object.defineProperty(video, 'error', { value: { code: 4, message: '' } })
		video.dispatchEvent(new Event('error'))

		const error = new shaka.util.Error(
			shaka.util.Error.Severity.CRITICAL,
			shaka.util.Error.Category.MEDIA,
			shaka.util.Error.Code.VIDEO_ERROR,
		)

		player.dispatchEvent(new shaka.util.FakeEvent('error', new Map([['detail', error]])))
		expect(onError.mock.calls).toEqual([['Playback failed (media error 4)']])

		vi.advanceTimersByTime(59_999)
		expect(lookup).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		await settleFetch()
		expect(video.src).toBe(`http://localhost${master(EXPIRES + 3600)}`)
		video.dispatchEvent(new Event('loadedmetadata'))
		expect(play).toHaveBeenCalledTimes(1)
	})

	it.each(['dispose', 'a DASH load'])('drops the URL and its refresh on %s', async (action) => {
		const { engine, video, load, lookup } = await hlsEngine(hlsPlayback())

		if (action === 'dispose') {
			await engine.dispose()
		} else {
			lookup.mockResolvedValue(playbackFactory.build())
			await engine.load('lmnopqrstuv')
			expect(load).toHaveBeenCalledTimes(1)
		}

		lookup.mockClear()
		expect(video.getAttribute('src')).toBeNull()
		vi.advanceTimersByTime(6 * 60 * 60_000)
		await settleFetch()
		expect(lookup).not.toHaveBeenCalled()
	})
})
