import { beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { delayPlaybackResponse } from './engine-backend-test-harness'
import { loadingEngine, pending, settleFetch, setupEngineTests, shaka } from './engine-test-harness'

/** The old stream's window; the replacement's ends 50 s later, as time passed. */
const OLD_WINDOW = { start: 100, end: 1000 }

const NEW_WINDOW = { start: 150, end: 1050 }

function livePlayback(airplay = false) {
	return playbackFactory.build({
		mode: 'live',
		durationSecs: null,
		sources: ['dash', 'hls'],
		airplay: airplay ? { url: 'http://localhost/live.m3u8' } : null,
	})
}

/** The parts of a media element that Happy DOM leaves out: its state, and what empties it. */
class FakeElement {
	public readyState = 4
	public currentTime = 995
	public paused = false
	public window = OLD_WINDOW
	public readonly play: Mock<HTMLVideoElement['play']>
	readonly #video: HTMLVideoElement

	public constructor(video: HTMLVideoElement) {
		this.#video = video

		for (const key of ['readyState', 'currentTime', 'paused'] as const) {
			Object.defineProperty(video, key, {
				configurable: true,
				get: () => this[key],
				set: (value: number) => {
					Object.assign(this, { [key]: value })
				},
			})
		}

		Object.defineProperty(video, 'seekable', {
			get: () => ({
				length: this.readyState > 0 ? 1 : 0,
				start: () => this.window.start,
				end: () => this.window.end,
			}),
		})
		this.play = spyOn(video, 'play').mockImplementation(async () => {
			this.paused = false
		})
		spyOn(video, 'load').mockImplementation(() => {
			this.empty()
		})
	}

	/** An emptied element is paused at 0, and fires no `pause`. */
	public empty(): void {
		Object.assign(this, { readyState: 0, currentTime: 0, paused: true })
	}

	public press(type: 'play' | 'pause'): void {
		this.paused = type === 'pause'
		this.#video.dispatchEvent(new Event(type))
	}

	public metadata(): void {
		this.readyState = 1
		this.#video.dispatchEvent(new Event('loadedmetadata'))
	}
}

/** A live stream that plays at the edge, with Shaka or on an AirPlay receiver. */
async function playingLive(airplay = false) {
	const loaded = await loadingEngine()
	const { video, player, finishLoad } = loaded
	const element = new FakeElement(video)
	Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', { value: airplay })

	const spies = [
		spyOn(player, 'getAssetUri').mockReturnValue('https://example.com/live'),
		spyOn(player, 'seekRange').mockReturnValue(OLD_WINDOW),
		spyOn(player, 'unload').mockImplementation(async () => {
			element.empty()
		}),
	]

	pending.push(() => {
		for (const spy of spies) {
			spy.mockRestore()
		}
	})
	await finishLoad(livePlayback(airplay))

	if (airplay) {
		element.metadata()
	}

	Object.assign(element, { readyState: 4, currentTime: 995, paused: false })
	element.play.mockClear()

	return { ...loaded, element, load: spyOn(shaka.Player.prototype, 'load').mockClear() }
}

/* What the viewer does while a load waits for the backend or for the stream counts, not what it began with. */
describe('player engine viewer intent during a load', () => {
	// Before the harness imports the engine, which reads it once.
	beforeAll(() => {
		Object.defineProperty(navigator, 'vendor', {
			configurable: true,
			value: 'Apple Computer, Inc.',
		})
	})
	setupEngineTests()

	it.each([
		{ place: 'back in the window', from: 995, to: 400, start: -600 },
		{ place: 'to the live edge', from: 400, to: 1000, start: undefined },
	])('keeps a seek $place made while a live lookup is pending', async ({ from, to, start }) => {
		const { engine, element, lookup, load } = await playingLive()
		element.currentTime = from
		const answer = delayPlaybackResponse(lookup)
		const reloading = engine.switchProtocol('hls')
		await settleFetch()
		element.currentTime = to
		answer(livePlayback())
		await reloading

		expect(load.mock.calls.map(([, startTime]) => startTime)).toEqual([start])
		expect(element.play).toHaveBeenCalledTimes(1)
	})

	it('returns to the live edge when only a stall put the viewer behind it', async () => {
		const { engine, element, lookup, load, player } = await playingLive()
		const now = spyOn(performance, 'now')
		pending.push(() => {
			now.mockRestore()
		})
		const started = performance.now()
		const buffering = new shaka.util.FakeEvent('buffering')
		Object.defineProperty(buffering, 'buffering', { value: true })
		now.mockReturnValue(started)
		player.dispatchEvent(buffering)
		now.mockReturnValue(started + 15_000)
		element.currentTime = 980
		const answer = delayPlaybackResponse(lookup)
		const reloading = engine.switchProtocol('hls')
		await settleFetch()
		answer(livePlayback())
		await reloading

		expect(load.mock.calls.map(([, startTime]) => startTime)).toEqual([undefined])
		// The new stream has not stalled yet.
		expect(engine.liveEdgeSlack()).toBe(10)
	})

	it.each([
		['pause', false, 0],
		['play', true, 1],
	] as const)(
		'keeps a %s made while a live lookup is pending',
		async (action, pausedBefore, plays) => {
			const { engine, element, lookup } = await playingLive()
			element.paused = pausedBefore
			const answer = delayPlaybackResponse(lookup)
			const reloading = engine.switchProtocol('hls')
			await settleFetch()
			element.press(action)
			answer(livePlayback())
			await reloading

			expect(element.play).toHaveBeenCalledTimes(plays)
		},
	)

	it.each([
		['starts a stream that nobody paused', false, 1],
		['leaves a stream paused that was paused while Shaka loaded it', true, 0],
	])('%s', async (_name, paused, plays) => {
		const { engine, element, lookup, load } = await playingLive()
		lookup.mockResolvedValue(livePlayback())
		const loading = Promise.withResolvers<undefined>()
		const loaded = Promise.withResolvers<undefined>()
		load.mockImplementationOnce(async () => {
			loading.resolve()
			await loaded.promise
		})
		const reloading = engine.switchProtocol('hls')
		await loading.promise

		if (paused) {
			element.press('play')
			element.press('pause')
		}

		loaded.resolve()
		await reloading

		expect(element.play).toHaveBeenCalledTimes(plays)
	})

	describe('on an AirPlay receiver', () => {
		it('keeps a seek made while a live lookup is pending', async () => {
			const { engine, element, lookup } = await playingLive(true)
			const answer = delayPlaybackResponse(lookup)
			const reloading = engine.switchProtocol('hls')
			await settleFetch()
			element.currentTime = 400
			answer(livePlayback(true))
			await reloading
			element.window = NEW_WINDOW
			element.metadata()

			expect(element.currentTime).toBe(450)
			expect(element.play).toHaveBeenCalledTimes(1)
		})

		it('keeps the place of a stream that is replaced before it started', async () => {
			const { engine, element, lookup } = await playingLive(true)
			element.currentTime = 400
			lookup.mockResolvedValueOnce(livePlayback(true))
			await engine.switchProtocol('hls')
			const answer = delayPlaybackResponse(lookup)
			const reloading = engine.switchProtocol('dash')
			await settleFetch()

			// The replaced stream's metadata: it neither seeks nor plays any more.
			element.metadata()
			expect(element.currentTime).toBe(0)
			expect(element.play).not.toHaveBeenCalled()

			answer(livePlayback(true))
			await reloading
			element.window = NEW_WINDOW
			element.metadata()

			expect(element.currentTime).toBe(450)
			expect(element.play).toHaveBeenCalledTimes(1)
		})

		it.each([
			['starts a stream that nobody paused', false, 1],
			['leaves a stream paused that was paused before its metadata', true, 0],
		])('%s', async (_name, paused, plays) => {
			const { engine, element, lookup } = await playingLive(true)
			lookup.mockResolvedValueOnce(livePlayback(true))
			await engine.switchProtocol('hls')

			if (paused) {
				element.press('play')
				element.press('pause')
			}

			element.metadata()

			expect(element.play).toHaveBeenCalledTimes(plays)
			expect(element.paused).toBe(paused)
		})
	})
})
