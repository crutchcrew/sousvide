import { beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { playbackFactory } from '#tests/factories/playback'
import { watchDocumentFactory } from '#tests/factories/watch-document'

import { loadingEngine, pending, setupEngineTests, shaka } from './engine-test-harness'
import { FAST_GOAL_SECS, PATIENT_GOAL_SECS } from './rebuffering'

const livePlayback = playbackFactory.params({
	mode: 'live',
	manifest: {
		kind: 'url',
		url: 'https://manifest.googlevideo.com/api/manifest/dash',
		format: 'dash',
	},
	durationSecs: null,
	live: { segmentSecs: 5, dvrWindowSecs: null, vp9: [] },
})

function setSeeking(video: HTMLVideoElement, seeking: boolean) {
	Object.defineProperty(video, 'seeking', { configurable: true, value: seeking })
}

function rebufferingGoal(player: InstanceType<typeof shaka.Player>) {
	return player.getConfiguration().streaming.rebufferingGoal
}

describe('player engine rebuffering goal', () => {
	setupEngineTests()

	/** What the spied `isBuffering` answers; `buffer()` sets it and reports a buffering change. */
	let buffering = false

	function buffer(player: InstanceType<typeof shaka.Player>, value: boolean) {
		buffering = value
		player.dispatchEvent(new shaka.util.FakeEvent('buffering'))
	}

	beforeEach(() => {
		buffering = false

		const isBuffering = spyOn(shaka.Player.prototype, 'isBuffering').mockImplementation(
			() => buffering,
		)

		pending.push(() => {
			isBuffering.mockRestore()
		})
	})

	// Happy DOM fires `playing` from `play()`; a browser fires it once media plays, as the tests do.
	beforeEach(() => {
		const play = spyOn(globalThis.window.HTMLMediaElement.prototype, 'play').mockResolvedValue()
		pending.push(() => {
			play.mockRestore()
		})
	})

	describe('for a VOD', () => {
		it('starts on the first append', async () => {
			const { player } = await loadingEngine(false, playbackFactory.build())
			buffer(player, true)
			expect(rebufferingGoal(player)).toBe(FAST_GOAL_SECS)
		})

		it('waits for the patient goal after a stall once playback started', async () => {
			const { player, video } = await loadingEngine(false, playbackFactory.build())
			video.dispatchEvent(new Event('playing'))
			buffer(player, true)
			expect(rebufferingGoal(player)).toBe(PATIENT_GOAL_SECS)
		})

		it('plays on the first append after a seek', async () => {
			const { player, video } = await loadingEngine(false, playbackFactory.build())
			video.dispatchEvent(new Event('playing'))
			buffer(player, true)
			buffer(player, false)
			// No `seeking` event: the buffering handler alone must see the seek.
			setSeeking(video, true)
			buffer(player, true)
			expect(rebufferingGoal(player)).toBe(FAST_GOAL_SECS)
		})

		it('plays on the first append after a seek during a stall', async () => {
			const { player, video } = await loadingEngine(false, playbackFactory.build())
			video.dispatchEvent(new Event('playing'))
			buffer(player, true)
			setSeeking(video, true)
			video.dispatchEvent(new Event('seeking'))
			expect(rebufferingGoal(player)).toBe(FAST_GOAL_SECS)
		})
	})

	describe('across loads', () => {
		it('keeps the live goal after a stall', async () => {
			const { player, video } = await loadingEngine(false, livePlayback.build())
			expect(rebufferingGoal(player)).toBe(5)
			video.dispatchEvent(new Event('playing'))
			buffer(player, true)
			expect(rebufferingGoal(player)).toBe(5)
		})

		it('starts a VOD after a live stream on the first append', async () => {
			const { engine, player, fetchPlayback } = await loadingEngine(false, livePlayback.build())
			fetchPlayback.mockResolvedValue(
				Response.json({ ...watchDocumentFactory.build(), playback: playbackFactory.build() }),
			)
			await engine.load('lmnopqrstuv')
			expect(rebufferingGoal(player)).toBe(FAST_GOAL_SECS)
		})

		it('sets the live goal after a VOD stall', async () => {
			const { engine, player, video, fetchPlayback } = await loadingEngine(
				false,
				playbackFactory.build(),
			)

			video.dispatchEvent(new Event('playing'))
			buffer(player, true)
			fetchPlayback.mockResolvedValue(
				Response.json({ ...watchDocumentFactory.build(), playback: livePlayback.build() }),
			)
			await engine.load('lmnopqrstuv')
			expect(rebufferingGoal(player)).toBe(5)
		})

		it('starts the next VOD on the first append after a stall', async () => {
			const { engine, player, video, fetchPlayback } = await loadingEngine(
				false,
				playbackFactory.build(),
			)

			video.dispatchEvent(new Event('playing'))
			buffer(player, true)
			fetchPlayback.mockResolvedValue(
				Response.json({ ...watchDocumentFactory.build(), playback: playbackFactory.build() }),
			)
			await engine.load('lmnopqrstuv')
			buffer(player, true)
			expect(rebufferingGoal(player)).toBe(FAST_GOAL_SECS)
		})
	})
})
