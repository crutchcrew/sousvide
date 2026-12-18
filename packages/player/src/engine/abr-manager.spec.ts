import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime } from 'bun:test'

import type shaka from '@crutchcrew/shaka'

import { shakaRequestFactory } from '../../tests/factories/shaka-request'
import {
	SPLICE_SAFE_MARGIN_SECS,
	spliceSafeMargin,
	splicesUpgrade,
	UpgradeSpliceAbrManager,
} from './abr-manager'
import {
	FakeAbrManager,
	fullHdVariant,
	hdVariant,
	hdVideo,
	sdVariant,
	sdVideo,
} from './abr-manager-test-harness'

describe('abr-manager', () => {
	describe('splicesUpgrade', () => {
		const hd = { width: 1280, height: 720, frameRate: 30 }
		const fullHd = { width: 1920, height: 1080, frameRate: 30 }

		// 720p to 1080p with two minutes buffered, long after any earlier splice.
		const upgrade = {
			from: hd,
			to: fullHd,
			live: false,
			bufferedAhead: 120,
			sinceLastSpliceMs: Number.POSITIVE_INFINITY,
			safeMargin: SPLICE_SAFE_MARGIN_SECS,
		}

		it('splices an upgrade in with a long buffer', () => {
			expect(splicesUpgrade(upgrade)).toBe(true)
		})

		it('splices the same size at a higher frame rate', () => {
			expect(splicesUpgrade({ ...upgrade, to: { ...hd, frameRate: 60 } })).toBe(true)
		})

		it('never splices a downgrade', () => {
			expect(splicesUpgrade({ ...upgrade, from: fullHd, to: hd })).toBe(false)
		})

		it('never splices a switch that keeps the picture, such as an audio change', () => {
			expect(splicesUpgrade({ ...upgrade, to: hd })).toBe(false)
		})

		it('never splices a switch to an audio-only variant', () => {
			expect(splicesUpgrade({ ...upgrade, to: null })).toBe(false)
		})

		it('never splices on a live stream', () => {
			expect(splicesUpgrade({ ...upgrade, live: true })).toBe(false)
		})

		it('never splices the first choice', () => {
			expect(splicesUpgrade({ ...upgrade, from: null })).toBe(false)
		})

		it('does not splice with only the safe margin plus 5 s buffered', () => {
			expect(splicesUpgrade({ ...upgrade, bufferedAhead: 15 })).toBe(false)
		})

		it('splices with a little more than that buffered', () => {
			expect(splicesUpgrade({ ...upgrade, bufferedAhead: 15.5 })).toBe(true)
		})

		it('does not splice within 10 s of the last splice', () => {
			expect(splicesUpgrade({ ...upgrade, sinceLastSpliceMs: 9999 })).toBe(false)
		})

		it('splices again 10 s after the last splice', () => {
			expect(splicesUpgrade({ ...upgrade, sinceLastSpliceMs: 10_000 })).toBe(true)
		})

		it('does not splice with only a wider margin plus 5 s buffered', () => {
			expect(splicesUpgrade({ ...upgrade, safeMargin: 115 })).toBe(false)
		})
	})

	describe('spliceSafeMargin', () => {
		const fullHd = { width: 1920, height: 1080, frameRate: 30 }
		const uhd = { width: 3840, height: 2160, frameRate: 30 }

		// 1080p was buffered up to 150 s before a downgrade; the playhead is at 60 s.
		const mark = { at: 150, before: fullHd }

		it('keeps 10 s without an earlier downgrade', () => {
			expect(spliceSafeMargin(null, fullHd, 60)).toBe(SPLICE_SAFE_MARGIN_SECS)
		})

		it('keeps everything before a downgrade from a picture as good as the target', () => {
			expect(spliceSafeMargin(mark, fullHd, 60)).toBe(90)
		})

		it('keeps 10 s when the picture before the downgrade is worse than the target', () => {
			expect(spliceSafeMargin(mark, uhd, 60)).toBe(SPLICE_SAFE_MARGIN_SECS)
		})

		it('keeps 10 s once the mark is behind the playhead', () => {
			expect(spliceSafeMargin(mark, fullHd, 160)).toBe(SPLICE_SAFE_MARGIN_SECS)
		})

		it('keeps 10 s when the mark is less than 10 s ahead', () => {
			expect(spliceSafeMargin(mark, fullHd, 145)).toBe(SPLICE_SAFE_MARGIN_SECS)
		})
	})

	describe('UpgradeSpliceAbrManager', () => {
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

		it('clears all but the safe margin on an upgrade, even one that costs less bandwidth', () => {
			inner.suggest(fullHdVariant, false, 0)

			expect(switchCallback).toHaveBeenCalledWith(fullHdVariant, true, SPLICE_SAFE_MARGIN_SECS)
		})

		it('passes a downgrade on exactly as Shaka asked', () => {
			inner.suggest(sdVariant, true, 2)

			expect(switchCallback).toHaveBeenCalledWith(sdVariant, true, 2)
		})

		it('clears all but the safe margin on a downgrade asked for in clearingSwitches', () => {
			manager.clearingSwitches(() => {
				inner.suggest(sdVariant, false, 0)
			})

			expect(switchCallback).toHaveBeenCalledWith(sdVariant, true, SPLICE_SAFE_MARGIN_SECS)
		})

		it('passes a downgrade after clearingSwitches on as Shaka asked', () => {
			manager.clearingSwitches(() => {
				inner.suggest(hdVariant, false, 0)
			})
			inner.suggest(sdVariant, false, 0)

			expect(switchCallback).toHaveBeenLastCalledWith(sdVariant, false, 0)
		})

		it('passes a switch on as Shaka asked before any variant streams', () => {
			activeVideo = null
			inner.suggest(fullHdVariant, false, 0)

			expect(switchCallback).toHaveBeenCalledWith(fullHdVariant, false, 0)
		})

		describe('segmentDownloaded', () => {
			const request = shakaRequestFactory.build({ requestStartTime: 10_000, timeToFirstByte: 300 })

			afterEach(() => {
				setSystemTime()
			})

			it('passes Shaka the transfer time without the request latency', () => {
				setSystemTime(10_500)
				manager.segmentDownloaded(500, 400_000, true, request)

				expect(inner.segmentDownloaded).toHaveBeenCalledWith(200, 400_000, true, request, undefined)
			})

			it('passes a body that arrived within 50 ms of the headers on as 50 ms', () => {
				setSystemTime(10_320)
				manager.segmentDownloaded(320, 400_000, true, request)

				expect(inner.segmentDownloaded).toHaveBeenCalledWith(50, 400_000, true, request, undefined)
			})

			it("passes Shaka's numbers on unchanged without a request", () => {
				manager.segmentDownloaded(500, 400_000, false)

				expect(inner.segmentDownloaded).toHaveBeenCalledWith(
					500,
					400_000,
					false,
					undefined,
					undefined,
				)
			})
		})

		describe('after a splice', () => {
			beforeEach(() => {
				inner.suggest(fullHdVariant, false, 0)
				activeVideo = sdVideo
			})

			it('passes the next upgrade within 10 s on as Shaka asked', () => {
				now = 9999
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, false, 0)
			})

			it('splices again once 10 s have passed', () => {
				now = 10_000
				inner.suggest(hdVariant, false, 0)

				expect(switchCallback).toHaveBeenLastCalledWith(hdVariant, true, SPLICE_SAFE_MARGIN_SECS)
			})
		})
	})
})
