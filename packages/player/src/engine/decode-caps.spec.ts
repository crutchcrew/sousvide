import { describe, expect, it } from 'bun:test'

import { playerTrackFactory } from '../../tests/factories/player-track'
import {
	afterDecodeTrip,
	currentDecodeCaps,
	DECODE_CAP_MAX_AGE_MS,
	decodeKey,
	lowerDecodeCap,
	onScreenTrack,
	storedDecodeCeiling,
	STRIKE_MAX_AGE_MS,
} from './decode-caps'

const now = 1_794_000_000_000

describe('decode caps', () => {
	/** Variants of 60 fps VP9 unless a spec says otherwise, none of them active. */
	const variantTrack = playerTrackFactory.params({
		frameRate: 60,
		videoCodec: 'vp09.00.51.08',
		active: false,
	})

	describe('decodeKey', () => {
		it.each([
			['vp09.00.51.08', 30, 'vp9'],
			['vp9', 24, 'vp9'],
			['vp09.00.51.08', 60, 'vp9p60'],
			['vp09.00.51.08', 50, 'vp9p60'],
			['vp09.00.51.08', 49, 'vp9p48'],
			['av01.0.08M.08', 48, 'av01p48'],
			['av01.0.08M.08', 33, 'av01p48'],
			['av01.0.08M.08', 32, 'av01'],
			['avc1.640028', 25, 'h264'],
			['avc3.640028', 60, 'h264p60'],
			['hev1.1.6.L93.B0', 30, 'hevc'],
			['dvh1.05.06', 30, 'dvh1'],
			['vp09.02.51.10.01.09.16.09.00', 60, 'vp9hdrp60'],
			['vp09.02.51.10', 24, 'vp9hdr'],
			['av01.0.13M.10.0.110.09.16.09.0', 60, 'av01hdrp60'],
			['av01.0.12M.10', 24, 'av01hdr'],
			['av01.0.12M.08', 24, 'av01'],
		])('keys %s at %i fps as %s', (codec, frameRate, key) => {
			expect(decodeKey(codec, frameRate)).toBe(key)
		})

		it('keys a variant without a frame rate by its codec alone', () => {
			expect(decodeKey('vp09.00.51.08', null)).toBe('vp9')
		})

		it.each([null, undefined, ''])('has no key without a codec (%p)', (codec) => {
			expect(decodeKey(codec, 30)).toBeNull()
		})
	})

	describe('currentDecodeCaps', () => {
		it('keeps a cap for 30 days and forgets it after', () => {
			const vp9Cap = { key: 'vp9p60', height: 720, savedAt: now - DECODE_CAP_MAX_AGE_MS }
			const av1Cap = { key: 'av01', height: 1080, savedAt: now - DECODE_CAP_MAX_AGE_MS - 1 }

			expect(currentDecodeCaps([vp9Cap, av1Cap], now)).toEqual([vp9Cap])
		})
	})

	describe('storedDecodeCeiling', () => {
		it('is Infinity without caps', () => {
			expect(
				storedDecodeCeiling([variantTrack.build({ width: 3840, height: 2160 })], [], now),
			).toBe(Infinity)
		})

		it('stays just below the first height above a cap', () => {
			const tracks = [480, 720, 1080, 2160].map((height) =>
				variantTrack.build({ width: (height * 16) / 9, height }),
			)

			const caps = [{ key: 'vp9p60', height: 720, savedAt: now }]

			expect(storedDecodeCeiling(tracks, caps, now)).toBe(1079)
		})

		it('lets a cap limit only the variants of its own key', () => {
			const tracks = [
				variantTrack.build({ width: 1280, height: 720 }),
				variantTrack.build({ width: 1920, height: 1080, frameRate: 30 }),
				variantTrack.build({ width: 1920, height: 1080, videoCodec: 'av01.0.08M.08' }),
			]

			const caps = [{ key: 'vp9p60', height: 720, savedAt: now }]

			expect(storedDecodeCeiling(tracks, caps, now)).toBe(Infinity)
		})

		it('drops a height where two keys mix and one is above its cap', () => {
			const tracks = [
				variantTrack.build({ width: 854, height: 480, frameRate: 30 }),
				variantTrack.build({ width: 1280, height: 720, frameRate: 30 }),
				variantTrack.build({ width: 1280, height: 720 }),
				variantTrack.build({ width: 1920, height: 1080, videoCodec: 'av01.0.08M.08' }),
			]

			const caps = [{ key: 'vp9p60', height: 480, savedAt: now }]

			expect(storedDecodeCeiling(tracks, caps, now)).toBe(719)
		})

		it('ignores an expired cap', () => {
			const tracks = [variantTrack.build({ width: 3840, height: 2160 })]
			const caps = [{ key: 'vp9p60', height: 1080, savedAt: now - DECODE_CAP_MAX_AGE_MS - 1 }]

			expect(storedDecodeCeiling(tracks, caps, now)).toBe(Infinity)
		})

		it('names a widescreen frame by its nominal height', () => {
			const tracks = [
				{ width: 1920, height: 804, frameRate: 24, videoCodec: 'av01.0.08M.08' },
				{ width: 1280, height: 536, frameRate: 24, videoCodec: 'av01.0.05M.08' },
			]

			const caps = [{ key: 'av01', height: 720, savedAt: now }]

			expect(storedDecodeCeiling(tracks, caps, now)).toBe(1079)
		})
	})

	describe('lowerDecodeCap', () => {
		it('caps the key one ladder step below the height that fell behind', () => {
			expect(lowerDecodeCap([], { key: 'vp9p60', height: 2160 }, now)).toEqual([
				{ key: 'vp9p60', height: 1440, savedAt: now },
			])
		})

		it('keeps a cap the key already had at or below, with its date, and the other keys', () => {
			const caps = [
				{ key: 'vp9p60', height: 720, savedAt: now - 1000 },
				{ key: 'av01', height: 1080, savedAt: now - 1000 },
			]

			expect(lowerDecodeCap(caps, { key: 'vp9p60', height: 1080 }, now)).toEqual(caps)
		})

		it('lowers a cap and starts its 30 days again', () => {
			const caps = [{ key: 'vp9p60', height: 1080, savedAt: now - 1000 }]

			expect(lowerDecodeCap(caps, { key: 'vp9p60', height: 1080 }, now)).toEqual([
				{ key: 'vp9p60', height: 720, savedAt: now },
			])
		})

		it('starts over from an expired cap', () => {
			const caps = [{ key: 'vp9p60', height: 360, savedAt: now - DECODE_CAP_MAX_AGE_MS - 1 }]

			expect(lowerDecodeCap(caps, { key: 'vp9p60', height: 1080 }, now)).toEqual([
				{ key: 'vp9p60', height: 720, savedAt: now },
			])
		})

		it('changes nothing for a fall at 144p', () => {
			expect(lowerDecodeCap([], { key: 'h264', height: 144 }, now)).toEqual([])
		})
	})

	describe('afterDecodeTrip', () => {
		const firstLoad = { key: 'vp9p60', height: 2160, load: 'first' }
		const noLimits = { caps: [], strikes: [], probes: [] }

		it('only strikes on the first fall behind', () => {
			expect(afterDecodeTrip(noLimits, firstLoad, now)).toEqual({
				caps: [],
				strikes: [{ key: 'vp9p60', height: 2160, load: 'first', struckAt: now }],
				probes: [],
			})
		})

		it('caps below the higher height once another load falls behind', () => {
			const struck = afterDecodeTrip(noLimits, firstLoad, now - 1000)

			expect(afterDecodeTrip(struck, { key: 'vp9p60', height: 1080, load: 'second' }, now)).toEqual(
				{ caps: [{ key: 'vp9p60', height: 1440, savedAt: now }], strikes: [], probes: [] },
			)
		})

		it('lets no load confirm its own strike', () => {
			const struck = afterDecodeTrip(noLimits, firstLoad, now - 1000)

			expect(afterDecodeTrip(struck, { key: 'vp9p60', height: 1440, load: 'first' }, now)).toEqual(
				struck,
			)
		})

		it('strikes again once the strike is 7 days old', () => {
			const struck = afterDecodeTrip(noLimits, firstLoad, now - STRIKE_MAX_AGE_MS - 1)

			expect(afterDecodeTrip(struck, { key: 'vp9p60', height: 1080, load: 'second' }, now)).toEqual(
				{
					caps: [],
					strikes: [{ key: 'vp9p60', height: 1080, load: 'second', struckAt: now }],
					probes: [],
				},
			)
		})

		it("starts the key's smooth time toward a probe over, and no other key's", () => {
			const vp9Cap = { key: 'vp9p60', height: 1080, savedAt: now - 1000 }
			const av1Cap = { key: 'av01', height: 1080, savedAt: now - 1000 }
			const av1Probe = { key: 'av01', smoothMs: 60_000, failures: 0, failedAt: 0 }

			const limits = {
				caps: [vp9Cap, av1Cap],
				strikes: [],
				probes: [{ key: 'vp9p60', smoothMs: 60_000, failures: 1, failedAt: now - 1000 }, av1Probe],
			}

			expect(afterDecodeTrip(limits, firstLoad, now).probes).toEqual([
				{ key: 'vp9p60', smoothMs: 0, failures: 1, failedAt: now - 1000 },
				av1Probe,
			])
		})

		it('strikes nothing below 144p', () => {
			expect(afterDecodeTrip(noLimits, { ...firstLoad, height: 108 }, now)).toEqual(noLimits)
		})

		it("keeps another key's strike apart", () => {
			const struck = afterDecodeTrip(noLimits, firstLoad, now - 1000)

			expect(
				afterDecodeTrip(struck, { key: 'av01p60', height: 2160, load: 'second' }, now).caps,
			).toEqual([])
		})
	})

	describe('onScreenTrack', () => {
		it('picks the active variant of the size on screen', () => {
			const tracks = [
				variantTrack.build({ width: 1280, height: 720 }),
				variantTrack.build({ width: 1280, height: 720, frameRate: 30, active: true }),
				variantTrack.build({ width: 1920, height: 1080 }),
			]

			expect(onScreenTrack(tracks, { width: 1280, height: 720 })).toBe(tracks[1])
		})

		it('blames the highest frame rate at that size when the active variant is another size', () => {
			const tracks = [
				variantTrack.build({ width: 1280, height: 720, frameRate: 30 }),
				variantTrack.build({ width: 1280, height: 720 }),
				variantTrack.build({ width: 1920, height: 1080, active: true }),
			]

			expect(onScreenTrack(tracks, { width: 1280, height: 720 })).toBe(tracks[1])
		})

		it('is null when no variant has the size on screen', () => {
			expect(
				onScreenTrack(
					[variantTrack.build({ width: 1280, height: 720, frameRate: 30, videoCodec: 'vp9' })],
					{ width: 640, height: 360 },
				),
			).toBeNull()
		})
	})
})
