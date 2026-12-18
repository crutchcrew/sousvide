import { afterEach, beforeEach, describe, expect, it, mock, spyOn, vi, type Mock } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { wideTracks } from '../../tests/factories/player-track'
import { loadingEngine, pending, setTracks, setupEngineTests, shaka } from './engine-test-harness'

/* The size cap (quality-caps.ts) as the engine measures it, and the viewing listeners' teardown. */
describe('player engine size cap', () => {
	setupEngineTests()

	const preferences = { preferred: 'auto', cellular: 'auto', minimum: '144p' }

	const playback = playbackFactory.build()

	/** Stands in for the browser's ResizeObserver, so a test can report a resize. */
	class FakeResizeObserver implements ResizeObserver {
		public static instances: FakeResizeObserver[] = []
		public observe = mock((): void => {
			// The test reports resizes itself.
		})

		public unobserve = mock((): void => {
			// Nothing observed to drop.
		})

		public disconnect = mock((): void => {
			// Counted by the dispose spec.
		})

		readonly #callback: ResizeObserverCallback

		public constructor(callback: ResizeObserverCallback) {
			this.#callback = callback
			FakeResizeObserver.instances.push(this)
		}

		public resize() {
			this.#callback([], this)
		}
	}

	/* The resolution queries the engine registered, newest last. */
	let queries: { media: string; list: EventTarget }[] = []

	/* The element's CSS box, read live so a test can resize it. */
	let box = { width: 0, height: 0 }

	/* Loaded and playing in a `width`x`height` CSS px element. */
	async function playingEngine(width: number, height: number) {
		box = { width, height }
		const loaded = await loadingEngine(false, playback, preferences)
		Object.defineProperties(loaded.video, {
			clientWidth: { configurable: true, get: () => box.width },
			clientHeight: { configurable: true, get: () => box.height },
		})
		setTracks(wideTracks)
		loaded.video.dispatchEvent(new Event('playing'))

		return loaded
	}

	beforeEach(() => {
		vi.useFakeTimers()
		queries = []
		FakeResizeObserver.instances = []
		Object.defineProperties(globalThis, {
			devicePixelRatio: { configurable: true, writable: true, value: 1 },
			ResizeObserver: { configurable: true, value: FakeResizeObserver },
			matchMedia: {
				configurable: true,
				value: (media: string) => {
					const list = new EventTarget()
					queries.push({ media, list })

					return list
				},
			},
		})
	})

	afterEach(() => {
		for (const name of ['devicePixelRatio', 'ResizeObserver', 'matchMedia']) {
			Reflect.deleteProperty(globalThis, name)
		}
	})

	it('caps a 640x360 player at 480p', async () => {
		const { player } = await playingEngine(640, 360)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 480 })
	})

	it('re-measures 250 ms after the player resizes', async () => {
		const { player } = await playingEngine(640, 360)
		// Theatre mode.
		box = { width: 1600, height: 900 }
		FakeResizeObserver.instances.at(-1)?.resize()
		vi.advanceTimersByTime(249)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 480 })
		vi.advanceTimersByTime(1)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
	})

	it('re-measures when the device pixel ratio changes', async () => {
		const { player } = await playingEngine(960, 540)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 720 })
		// The window moves to a Retina screen: the CSS box stays 960x540.
		Object.defineProperty(globalThis, 'devicePixelRatio', { value: 2 })
		queries.at(-1)?.list.dispatchEvent(new Event('change'))
		vi.advanceTimersByTime(250)
		expect(player.getConfiguration().abr.restrictions).toMatchObject({ maxHeight: 1080 })
		expect(queries.map(({ media }) => media)).toEqual([
			'(resolution: 1dppx)',
			'(resolution: 2dppx)',
		])
	})

	describe('after dispose', () => {
		let configure: Mock<InstanceType<typeof shaka.Player>['configure']>

		beforeEach(() => {
			configure = spyOn(shaka.Player.prototype, 'configure')
			pending.push(() => {
				configure.mockRestore()
			})
			// Hidden, so a visibilitychange would start the hidden cap's timer.
			Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
		})

		afterEach(() => {
			Reflect.deleteProperty(document, 'visibilityState')
		})

		it('no longer re-applies the caps', async () => {
			const { engine } = await playingEngine(640, 360)
			// Autoplayed, so a click would lift a cap.
			engine.markAutoplayed()
			await engine.dispose()
			configure.mockClear()
			const timers = vi.getTimerCount()
			document.dispatchEvent(new Event('pointerdown'))
			document.dispatchEvent(new Event('visibilitychange'))
			queries.at(-1)?.list.dispatchEvent(new Event('change'))
			vi.advanceTimersByTime(60_000)
			expect({
				configured: configure.mock.calls.length,
				scheduled: vi.getTimerCount() - timers,
				resizeDisconnected: FakeResizeObserver.instances.at(-1)?.disconnect.mock.calls.length,
				queries: queries.length,
			}).toEqual({ configured: 0, scheduled: 0, resizeDisconnected: 1, queries: 1 })
		})
	})
})
