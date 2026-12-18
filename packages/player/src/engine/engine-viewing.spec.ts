import { afterEach, beforeEach, describe, expect, it, spyOn, vi, type Mock } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { wideTracks } from '../../tests/factories/player-track'
import { loadingEngine, pending, setTracks, setupEngineTests, shaka } from './engine-test-harness'

/* The caps for quality nobody can see (quality-caps.ts), as the engine applies them. */
describe('player engine viewing caps', () => {
	setupEngineTests()

	const preferences = { preferred: 'auto', cellular: 'auto', minimum: '144p' }

	const playback = playbackFactory.build()

	let visibility = 'visible'

	/* Loaded and playing, so the caps apply without waiting for a load. */
	async function playingEngine(quality = preferences) {
		const loaded = await loadingEngine(false, playback, quality)
		setTracks(wideTracks)
		loaded.video.dispatchEvent(new Event('playing'))

		return loaded
	}

	/* Started by itself, like a queue advance, then playing. */
	async function autoplayedEngine() {
		const loaded = await loadingEngine(false, playback, preferences)
		loaded.engine.markAutoplayed()
		setTracks(wideTracks)
		loaded.video.dispatchEvent(new Event('playing'))

		return loaded
	}

	function show(state: 'visible' | 'hidden') {
		visibility = state
		document.dispatchEvent(new Event('visibilitychange'))
	}

	beforeEach(() => {
		vi.useFakeTimers()
		visibility = 'visible'
		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => visibility,
		})
	})

	afterEach(() => {
		Reflect.deleteProperty(document, 'visibilityState')
		Reflect.deleteProperty(document, 'pictureInPictureElement')
	})

	it('caps Auto at 360p a minute after the page is hidden, and lifts it once it shows', async () => {
		const { player } = await playingEngine()
		show('hidden')
		vi.advanceTimersByTime(59_000)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		vi.advanceTimersByTime(1000)
		// The cap applies from a timer of its own, which Bun's fake clock runs on the next advance.
		vi.advanceTimersByTime(0)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 360 })
		show('visible')
		vi.advanceTimersByTime(0)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
	})

	it('leaves picture-in-picture uncapped while the page is hidden', async () => {
		const { player, video } = await playingEngine()
		Object.defineProperty(document, 'pictureInPictureElement', {
			configurable: true,
			value: video,
		})
		show('hidden')
		vi.advanceTimersByTime(60_000)
		vi.advanceTimersByTime(0)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
	})

	it('holds the minimum above the hidden cap', async () => {
		const { player } = await playingEngine({ ...preferences, minimum: '720p' })
		show('hidden')
		vi.advanceTimersByTime(60_000)
		vi.advanceTimersByTime(0)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({
			minHeight: 720,
			maxHeight: 720,
		})
	})

	describe('with a manual pick', () => {
		beforeEach(() => {
			const select = spyOn(shaka.Player.prototype, 'selectVariantTrack').mockImplementation(() => {
				// The harness has no streaming engine to switch.
			})

			pending.push(() => {
				select.mockRestore()
			})
		})

		it('leaves it alone while the page is hidden', async () => {
			const { engine, player } = await playingEngine()
			engine.selectQuality({ height: 1080, fps: 30 })
			show('hidden')
			vi.advanceTimersByTime(60_000)
			vi.advanceTimersByTime(0)
			expect(player.getConfiguration().abr).toMatchObject({
				enabled: false,
				restrictions: { maxHeight: 2160 },
			})
		})
	})

	describe('an autoplayed video', () => {
		it('is capped at 720p', async () => {
			const { player } = await autoplayedEngine()
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 720 })
		})

		it.each(['keydown', 'pointerdown'])('is uncapped by a %s on the page', async (type) => {
			const { player } = await autoplayedEngine()
			document.dispatchEvent(new Event(type))
			vi.advanceTimersByTime(0)
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 2160 })
		})

		it('is uncapped by picking Auto in the quality menu', async () => {
			const { engine, player } = await autoplayedEngine()
			engine.selectQuality(null)
			expect(player.getConfiguration().abr).toMatchObject({
				enabled: true,
				restrictions: { maxHeight: 2160 },
			})
		})
	})

	describe('during a load', () => {
		let configure: Mock<InstanceType<typeof shaka.Player>['configure']>

		beforeEach(() => {
			configure = spyOn(shaka.Player.prototype, 'configure')
			pending.push(() => {
				configure.mockRestore()
			})
		})

		it('waits for it before applying a cap, and applies the cap once it finishes', async () => {
			const { player, video, finishLoad } = await loadingEngine(false, undefined, preferences)
			setTracks(wideTracks)
			video.dispatchEvent(new Event('playing'))
			configure.mockClear()
			show('hidden')
			vi.advanceTimersByTime(60_000)
			vi.advanceTimersByTime(0)
			expect(configure).not.toHaveBeenCalled()
			await finishLoad(playback)
			// The deferred re-application retries every 250 ms while the load runs.
			vi.advanceTimersByTime(250)
			expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 360 })
		})
	})
})
