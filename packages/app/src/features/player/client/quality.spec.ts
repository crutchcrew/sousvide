import { describe, expect, it } from 'bun:test'

import {
	abrRestrictions,
	mpdFrameSizes,
	nominalHeight,
	preferenceHeight,
	qualityLabel,
	qualityLevels,
	rungBelow,
	trackQuality,
} from './quality'

/* Frame sizes and YouTube's `qualityLabel` for them, from the player responses of a 4K 16:9 film
 * (aqz-KE-bpKQ), a 2.39:1 film (_cMxraX_5RE) and a portrait short (k5Z7sFwFF7Q), 2026-11-14. */
const YOUTUBE_LABELS = [
	[3840, 2160, 2160],
	[2560, 1440, 1440],
	[1920, 1080, 1080],
	[854, 480, 480],
	[256, 144, 144],
	[2048, 858, 1080],
	[1920, 804, 1080],
	[1280, 536, 720],
	[854, 358, 480],
	[640, 268, 360],
	[426, 178, 240],
	[256, 128, 144],
	[1080, 1920, 1080],
	[720, 1280, 720],
	[608, 1080, 480],
	[480, 854, 480],
	[144, 256, 144],
] as const

const widescreenTracks = [
	[2048, 858],
	[1920, 804],
	[1280, 536],
	[854, 358],
	[256, 128],
].map(([width, height]) => ({ width, height, frameRate: 24, active: false }))

const shortTracks = [
	[1080, 1920],
	[720, 1280],
	[608, 1080],
	[480, 854],
	[144, 256],
].map(([width, height]) => ({ width, height, frameRate: 30, active: false }))

describe('quality', () => {
	describe('nominalHeight', () => {
		it.each(YOUTUBE_LABELS)('names %ix%i as YouTube does (%ip)', (width, height, label) => {
			expect(nominalHeight(width, height)).toBe(label)
		})

		it('names a track without a width by its height', () => {
			expect(nominalHeight(null, 720)).toBe(720)
		})
	})

	describe('trackQuality', () => {
		it('rounds the frame rate', () => {
			expect(trackQuality({ width: 1920, height: 1080, frameRate: 59.94 })).toEqual({
				height: 1080,
				fps: 60,
			})
		})

		it('has no quality for a track without a height', () => {
			expect(trackQuality({ width: null, height: null, frameRate: 30 })).toBeNull()
		})
	})

	describe('qualityLabel', () => {
		it.each([
			[{ height: 1080, fps: 60 }, '1080p60'],
			[{ height: 1080, fps: 30 }, '1080p'],
			[{ height: 1080, fps: 24 }, '1080p'],
			[{ height: 720, fps: null }, '720p'],
		])('labels %o as %s', (quality, label) => {
			expect(qualityLabel(quality)).toBe(label)
		})
	})

	describe('qualityLevels', () => {
		it('lists a widescreen film by YouTube names, one level per name', () => {
			expect(qualityLevels(widescreenTracks, 144)).toEqual([
				{ height: 144, fps: 24, active: false },
				{ height: 480, fps: 24, active: false },
				{ height: 720, fps: 24, active: false },
				{ height: 1080, fps: 24, active: false },
			])
		})

		it('lists a short by its short side', () => {
			expect(qualityLevels(shortTracks, 144).map(({ height }) => height)).toEqual([
				144, 480, 720, 1080,
			])
		})

		it('keeps the highest frame rate of a height and marks it active when any track of it plays', () => {
			const tracks = [
				{ width: 1280, height: 720, frameRate: 60, active: false },
				{ width: 1280, height: 720, frameRate: 30, active: true },
			]

			expect(qualityLevels(tracks, 144)).toEqual([{ height: 720, fps: 60, active: true }])
		})

		it('leaves out levels below the minimum by name, not by pixel height', () => {
			expect(qualityLevels(widescreenTracks, 1080)).toEqual([
				{ height: 1080, fps: 24, active: false },
			])
		})

		it('lists every level when none reaches the minimum', () => {
			expect(qualityLevels(widescreenTracks, 2160)).toHaveLength(4)
		})

		it('skips tracks without a height', () => {
			expect(
				qualityLevels([{ width: null, height: null, frameRate: null, active: true }], 144),
			).toEqual([])
		})
	})

	describe('rungBelow', () => {
		it.each([
			[1080, 720],
			[2160, 1440],
			[240, 144],
			[1000, 720],
		])('steps %i down to %i', (height, below) => {
			expect(rungBelow(height)).toBe(below)
		})

		it('has no step below 144p', () => {
			expect(rungBelow(144)).toBeNull()
		})
	})

	describe('mpdFrameSizes', () => {
		it('reads the size, frame rate and codec of each video Representation and skips audio', () => {
			const mpd = `<MPD><Period><AdaptationSet mimeType="video/mp4">
				<Representation id="137" codecs="avc1.640028" bandwidth="3360834" width="1920" height="804" frameRate="24"/>
				<Representation height="536" id="136" width="1280"/>
				<Representation id="303" codecs="vp9" width="1920" height="1080" frameRate="60000/1001"/>
			</AdaptationSet><AdaptationSet mimeType="audio/mp4">
				<Representation id="140" bandwidth="130000" audioSamplingRate="44100"/>
			</AdaptationSet></Period></MPD>`

			expect(mpdFrameSizes(mpd)).toEqual([
				{ width: 1920, height: 804, frameRate: 24, videoCodec: 'avc1.640028' },
				{ width: 1280, height: 536, frameRate: null, videoCodec: null },
				{ width: 1920, height: 1080, frameRate: 60_000 / 1001, videoCodec: 'vp9' },
			])
		})

		it("gives a Representation its set's codecs and frame rate when it has none", () => {
			// The shape youtubei.js's `toDash` builds when every Representation of a set shares them.
			const mpd = `<MPD><Period>
				<AdaptationSet id="1" mimeType="video/webm" codecs="vp09.00.51.08" maxPlayoutRate="1" frameRate="60" contentType="video">
					<Representation id="315" bandwidth="26000000" width="3840" height="2160"/>
					<Representation id="303" bandwidth="4400000" width="1920" height="1080" frameRate="30"/>
				</AdaptationSet>
				<AdaptationSet id="2" mimeType="video/mp4" contentType="video">
					<Representation id="137" bandwidth="4000000" width="1920" height="1080" codecs="avc1.640028" frameRate="24"/>
				</AdaptationSet></Period></MPD>`

			expect(mpdFrameSizes(mpd)).toEqual([
				{ width: 3840, height: 2160, frameRate: 60, videoCodec: 'vp09.00.51.08' },
				{ width: 1920, height: 1080, frameRate: 30, videoCodec: 'vp09.00.51.08' },
				{ width: 1920, height: 1080, frameRate: 24, videoCodec: 'avc1.640028' },
			])
		})
	})

	describe('preferenceHeight', () => {
		it.each([
			['1080p', 1080],
			['144p', 144],
			['auto', Infinity],
			['max', Infinity],
			['', Infinity],
		])('reads %s as %d', (preference, height) => {
			expect(preferenceHeight(preference)).toBe(height)
		})
	})

	describe('abrRestrictions', () => {
		it('caps a widescreen film at the short side of its 1080p frames', () => {
			expect(abrRestrictions(widescreenTracks, { floor: 144, ceiling: 1080 })).toEqual({
				minHeight: 128,
				maxHeight: 858,
			})
		})

		it('floors a widescreen film at the short side of its first 1080p frame', () => {
			expect(abrRestrictions(widescreenTracks, { floor: 1080, ceiling: Infinity })).toEqual({
				minHeight: 804,
				maxHeight: 858,
			})
		})

		it('caps a short at 720p by its short side', () => {
			expect(abrRestrictions(shortTracks, { floor: 144, ceiling: 720 })).toEqual({
				minHeight: 144,
				maxHeight: 720,
			})
		})

		it('keeps 480p for a 480p cap on a short, including its 608x1080 frames', () => {
			expect(abrRestrictions(shortTracks, { floor: 144, ceiling: 480 }).maxHeight).toBe(608)
		})

		it('relaxes a floor above every track', () => {
			expect(abrRestrictions(widescreenTracks, { floor: 2160, ceiling: Infinity })).toEqual({
				minHeight: 0,
				maxHeight: 858,
			})
		})

		it('keeps the lowest track for a ceiling below every track', () => {
			expect(abrRestrictions(widescreenTracks, { floor: 0, ceiling: 100 }).maxHeight).toBe(128)
		})

		it('lets the floor win over a lower ceiling', () => {
			expect(abrRestrictions(widescreenTracks, { floor: 1080, ceiling: 480 })).toEqual({
				minHeight: 804,
				maxHeight: 804,
			})
		})

		it('uses the nominal heights before the tracks are known', () => {
			expect(abrRestrictions([], { floor: 360, ceiling: 480 })).toEqual({
				minHeight: 360,
				maxHeight: 480,
			})
		})
	})
})
