import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	spyOn,
	vi,
} from 'bun:test'

import { Window } from 'happy-dom'

import { playbackFactory } from '#tests/factories/playback'
import { watchDocumentFactory } from '#tests/factories/watch-document'

import { BANDWIDTH_SAVE_INTERVAL_MS, LIVE_DEFAULT_ESTIMATE } from './bandwidth-memory'
import { loadingEngine, pending, setupEngineTests, type shaka } from './engine-test-harness'
import { readBandwidth, writeBandwidth } from './storage'

const livePlaybackFactory = playbackFactory.params({
	mode: 'live',
	manifest: {
		kind: 'url',
		url: 'https://manifest.googlevideo.com/api/manifest/dash',
		format: 'dash',
	},
	durationSecs: null,
	live: { segmentSecs: 5, dvrWindowSecs: null, vp9: [] },
})

function seed(player: InstanceType<typeof shaka.Player>) {
	return player.getConfiguration().abr.defaultBandwidthEstimate
}

describe('player engine bandwidth estimate', () => {
	setupEngineTests()

	beforeAll(() => {
		globalThis.localStorage = new Window({ url: 'http://localhost' }).localStorage
	})

	beforeEach(() => {
		localStorage.clear()
	})

	afterAll(() => {
		Reflect.deleteProperty(globalThis, 'localStorage')
	})

	describe('for a live stream', () => {
		it.each([null, 1_000_000, 20_000_000])(
			'seeds from 5 Mbps whatever is saved (%p)',
			async (saved) => {
				if (saved !== null) {
					writeBandwidth('shared', saved)
				}

				const { player } = await loadingEngine(false, livePlaybackFactory.build())

				expect(seed(player)).toBe(LIVE_DEFAULT_ESTIMATE)
			},
		)

		it('never saves its estimate', async () => {
			const { engine, player } = await loadingEngine(false, livePlaybackFactory.build())

			const stats = spyOn(player, 'getStats').mockReturnValue({
				...player.getStats(),
				estimatedBandwidth: 3_000_000,
			})

			pending.push(() => {
				stats.mockRestore()
			})

			await engine.dispose()

			expect(readBandwidth('shared')).toBeNull()
		})
	})

	describe('for a VOD', () => {
		it('seeds from the saved estimate', async () => {
			writeBandwidth('shared', 20_000_000)

			const { player } = await loadingEngine(false, playbackFactory.build())

			expect(seed(player)).toBe(20_000_000)
		})

		it('saves the estimate every 30 s while it plays', async () => {
			vi.useFakeTimers()

			const { player } = await loadingEngine(false, playbackFactory.build())

			const stats = spyOn(player, 'getStats').mockReturnValue({
				...player.getStats(),
				estimatedBandwidth: 12_000_000,
			})

			pending.push(() => {
				stats.mockRestore()
			})

			vi.advanceTimersByTime(BANDWIDTH_SAVE_INTERVAL_MS)

			expect(readBandwidth('shared')).toBe(12_000_000)
		})

		describe('when the connection changes', () => {
			// Replaced before each spec, once the harness has installed Happy DOM's EventTarget.
			let connection = Object.assign(new EventTarget(), { type: 'wifi' })

			beforeEach(() => {
				connection = Object.assign(new EventTarget(), { type: 'wifi' })
				Object.defineProperty(navigator, 'connection', { configurable: true, value: connection })
			})

			afterEach(() => {
				Reflect.deleteProperty(navigator, 'connection')
			})

			it('saves nothing for 15 s, then saves under the new connection', async () => {
				vi.useFakeTimers()

				const { player } = await loadingEngine(false, playbackFactory.build())

				const stats = spyOn(player, 'getStats').mockReturnValue({
					...player.getStats(),
					estimatedBandwidth: 12_000_000,
				})

				pending.push(() => {
					stats.mockRestore()
				})

				vi.advanceTimersByTime(BANDWIDTH_SAVE_INTERVAL_MS - 10_000)
				connection.type = 'cellular'
				connection.dispatchEvent(new Event('change'))
				vi.advanceTimersByTime(10_000)
				const settling = [readBandwidth('wifi'), readBandwidth('cellular')]
				vi.advanceTimersByTime(BANDWIDTH_SAVE_INTERVAL_MS)

				expect([settling, [readBandwidth('wifi'), readBandwidth('cellular')]]).toEqual([
					[null, null],
					[null, 12_000_000],
				])
			})
		})

		it('saves nothing on a tick before Shaka has samples', async () => {
			vi.useFakeTimers()

			const { player } = await loadingEngine(false, playbackFactory.build())

			// Shaka reports the seed until it has samples.
			const stats = spyOn(player, 'getStats').mockReturnValue({
				...player.getStats(),
				estimatedBandwidth: seed(player),
			})

			pending.push(() => {
				stats.mockRestore()
			})

			vi.advanceTimersByTime(BANDWIDTH_SAVE_INTERVAL_MS)

			expect(localStorage.getItem('youtube_player_bandwidth')).toBeNull()
		})

		it('stops saving on a tick once disposed', async () => {
			vi.useFakeTimers()

			const { engine, player } = await loadingEngine(false, playbackFactory.build())

			const stats = spyOn(player, 'getStats').mockReturnValue({
				...player.getStats(),
				estimatedBandwidth: 12_000_000,
			})

			pending.push(() => {
				stats.mockRestore()
			})

			await engine.dispose()
			const saved = readBandwidth('shared')
			localStorage.clear()
			vi.advanceTimersByTime(BANDWIDTH_SAVE_INTERVAL_MS)

			expect([saved, localStorage.getItem('youtube_player_bandwidth')]).toEqual([12_000_000, null])
		})

		it('stops saving on a tick once unloaded for the next video', async () => {
			vi.useFakeTimers()

			const { engine, player, fetchPlayback } = await loadingEngine(false, playbackFactory.build())

			const stats = spyOn(player, 'getStats').mockReturnValue({
				...player.getStats(),
				estimatedBandwidth: 12_000_000,
			})

			pending.push(() => {
				stats.mockRestore()
			})

			fetchPlayback.mockResolvedValueOnce(
				Response.json({ ...watchDocumentFactory.build(), playback: livePlaybackFactory.build() }),
			)
			await engine.load('lmnopqrstuv')
			const saved = readBandwidth('shared')
			localStorage.clear()
			vi.advanceTimersByTime(BANDWIDTH_SAVE_INTERVAL_MS)

			expect([saved, localStorage.getItem('youtube_player_bandwidth')]).toEqual([12_000_000, null])
		})

		it("doesn't save an unmeasured seed when the next load seeds from another estimate", async () => {
			writeBandwidth('shared', 20_000_000)

			const { engine, player, fetchPlayback } = await loadingEngine(false, playbackFactory.build())

			// No samples yet: Shaka still reports this load's seed.
			const stats = spyOn(player, 'getStats').mockReturnValue({
				...player.getStats(),
				estimatedBandwidth: 20_000_000,
			})

			pending.push(() => {
				stats.mockRestore()
			})

			// Another tab measured the connection meanwhile.
			writeBandwidth('shared', 8_000_000)
			fetchPlayback.mockResolvedValueOnce(
				Response.json({ ...watchDocumentFactory.build(), playback: playbackFactory.build() }),
			)
			await engine.load('lmnopqrstuv')

			expect([readBandwidth('shared'), seed(player)]).toEqual([8_000_000, 8_000_000])
		})
	})
})
