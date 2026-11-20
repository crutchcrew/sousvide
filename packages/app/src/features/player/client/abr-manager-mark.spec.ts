import { beforeEach, describe, expect, it, mock } from 'bun:test'

import type shaka from '@crutchcrew/shaka'

import { SPLICE_SAFE_MARGIN_SECS, UpgradeSpliceAbrManager } from './abr-manager'
import {
	FakeAbrManager,
	fullHdVariant,
	fullHdVideo,
	hdVariant,
	hdVideo,
	sdVariant,
	sdVideo,
} from './abr-manager-test-harness'

describe('UpgradeSpliceAbrManager', () => {
	describe('the lower-quality mark', () => {
		let inner = new FakeAbrManager()
		let switchCallback = mock()
		let activeVideo: shaka.extern.Stream | null = hdVideo
		let media = new EventTarget()
		let now = 0
		let playhead = 0
		let bufferedAhead = 120
		let manager: UpgradeSpliceAbrManager

		beforeEach(() => {
			inner = new FakeAbrManager()
			switchCallback = mock()
			activeVideo = hdVideo
			media = new EventTarget()
			now = 0
			playhead = 0
			bufferedAhead = 120

			manager = new UpgradeSpliceAbrManager(
				inner,
				{
					activeVideo: () => activeVideo,
					isLive: () => false,
					bufferedAhead: () => bufferedAhead,
					playhead: () => playhead,
					media,
				},
				() => now,
			)

			manager.init(switchCallback, mock())
		})

		it('marks a downgrade that cleared the buffer at the end of its safe margin', () => {
			playhead = 30
			inner.suggest(sdVariant, true, 30)
			activeVideo = sdVideo
			playhead = 40
			now = 10_000
			inner.suggest(hdVariant, false, 0)

			// 480p from 60 s, the playhead at 40 s.
			expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, 20)
		})

		describe('after a downgrade', () => {
			// 720p is buffered from 30 s to 150 s when Auto drops to 480p (a cap, say).
			beforeEach(() => {
				playhead = 30
				inner.suggest(sdVariant, false, 0)
				activeVideo = sdVideo
				bufferedAhead = 300
			})

			it('keeps the 720p buffered before it on an upgrade back to 720p', () => {
				playhead = 90
				now = 60_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, 60)
			})

			it('keeps 10 s on an upgrade past the picture before it', () => {
				playhead = 90
				now = 60_000
				inner.suggest(fullHdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(
					fullHdVariant,
					true,
					SPLICE_SAFE_MARGIN_SECS,
				)
			})

			it('keeps 10 s once the playhead has passed it', () => {
				playhead = 160
				now = 130_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, SPLICE_SAFE_MARGIN_SECS)
			})

			it('keeps 10 s after a seek', () => {
				media.dispatchEvent(new Event('seeking'))
				playhead = 90
				now = 60_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, SPLICE_SAFE_MARGIN_SECS)
			})

			it('keeps 10 s after a load', () => {
				manager.stop()
				playhead = 90
				now = 60_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, SPLICE_SAFE_MARGIN_SECS)
			})

			it('keeps 10 s after a manual pick', () => {
				manager.disable()
				manager.enable()
				playhead = 90
				now = 60_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, SPLICE_SAFE_MARGIN_SECS)
			})

			it('keeps the first mark through a second downgrade', () => {
				activeVideo = hdVideo
				playhead = 40
				inner.suggest(sdVariant, false, 0)
				activeVideo = sdVideo
				playhead = 90
				now = 60_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, 60)
			})

			it('keeps 10 s on the upgrade after the one that kept it', () => {
				playhead = 90
				now = 60_000
				inner.suggest(hdVariant, false, 0)
				activeVideo = sdVideo
				now = 70_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, SPLICE_SAFE_MARGIN_SECS)
			})
		})

		it('keeps a mark ahead when an upgrade passes through without a splice', () => {
			// 1080p to 150 s, then 480p; too little buffered to splice 720p in before 150 s.
			activeVideo = fullHdVideo
			playhead = 30
			inner.suggest(sdVariant, false, 0)
			activeVideo = sdVideo
			playhead = 40
			bufferedAhead = 112
			now = 30_000
			inner.suggest(hdVariant, false, 0)
			activeVideo = hdVideo
			playhead = 60
			bufferedAhead = 300
			now = 60_000
			inner.suggest(fullHdVariant, false, 0)

			expect(switchCallback.mock.calls).toEqual([
				[sdVariant, false, 0],
				[hdVariant, false, 0],
				[fullHdVariant, true, 90],
			])
		})

		describe('after an upgrade that passed through behind a splice', () => {
			/*
			 * 480p to 720p spliced at 0 s; 720p to 1080p too soon after it, so the 1080p is appended after
			 * 60 s of 720p; then a dip from 1080p back to 720p at 10 s.
			 */
			beforeEach(() => {
				activeVideo = sdVideo
				inner.suggest(hdVariant, false, 0)
				activeVideo = hdVideo
				playhead = 4
				bufferedAhead = 60
				now = 4000
				inner.suggest(fullHdVariant, false, 0)
				activeVideo = fullHdVideo
				playhead = 10
				bufferedAhead = 120
				now = 10_000
				inner.suggest(hdVariant, false, 0)
				activeVideo = hdVideo
			})

			it('keeps 10 s on the next upgrade, not the 720p before the dip', () => {
				playhead = 20
				now = 20_000
				inner.suggest(fullHdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(
					fullHdVariant,
					true,
					SPLICE_SAFE_MARGIN_SECS,
				)
			})

			it('marks a dip once the playhead passes the 720p', () => {
				activeVideo = fullHdVideo
				playhead = 70
				now = 70_000
				inner.suggest(hdVariant, false, 0)
				activeVideo = hdVideo
				playhead = 80
				now = 80_000
				inner.suggest(fullHdVariant, false, 0)

				// The second dip left 1080p buffered up to 190 s.
				expect(switchCallback).toHaveBeenLastCalledWith(fullHdVariant, true, 110)
			})
		})
	})
})
