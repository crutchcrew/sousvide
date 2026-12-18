import { describe, expect, it } from 'bun:test'

import { playerTrackFactory } from '../../tests/factories/player-track'
import { abrRestrictions } from './quality'
import { qualityBounds, sizeCeiling } from './quality-caps'

describe('quality-caps', () => {
	/* Frame sizes of a 16:9 film, a 2.39:1 film (_cMxraX_5RE), a 2.39:1 film that goes to 2160p and a
	 * portrait short (k5Z7sFwFF7Q), as in quality.spec.ts. */
	const wideTracks = [
		[3840, 2160],
		[2560, 1440],
		[1920, 1080],
		[1280, 720],
		[854, 480],
		[640, 360],
		[426, 240],
		[256, 144],
	].map(([width = 0, height = 0]) => playerTrackFactory.build({ width, height }))

	const filmTracks = [
		[2048, 858],
		[1920, 804],
		[1280, 536],
		[854, 358],
		[640, 268],
		[256, 128],
	].map(([width = 0, height = 0]) => playerTrackFactory.build({ width, height }))

	const cinemaTracks = [
		[3840, 1608],
		[2560, 1072],
		[1920, 804],
		[1280, 536],
		[854, 358],
		[640, 268],
	].map(([width = 0, height = 0]) => playerTrackFactory.build({ width, height }))

	const shortTracks = [
		[1080, 1920],
		[720, 1280],
		[608, 1080],
		[480, 854],
		[360, 640],
		[144, 256],
	].map(([width = 0, height = 0]) => playerTrackFactory.build({ width, height }))

	/* Visible, chosen and unmeasured: no cap applies. */
	const uncapped = { hiddenLong: false, autoplayed: false, element: null, elsewhere: false }

	const auto = {
		manual: false,
		preference: 'auto',
		minimum: 144,
		tracks: wideTracks,
		startupCeiling: Infinity,
		decodeCeiling: Infinity,
		viewing: uncapped,
	}

	describe('sizeCeiling', () => {
		it.each([
			[356, 200, 480],
			[640, 360, 480],
			[854, 480, 480],
			[855, 481, 720],
			[1366, 768, 1080],
			[1920, 1080, 1080],
			[2560, 1440, 1440],
			[2880, 1620, 2160],
		])('caps a 16:9 video in a %ix%i device px player at %ip', (width, height, ceiling) => {
			expect(sizeCeiling({ width, height }, wideTracks)).toBe(ceiling)
		})

		it('caps nothing when no track covers the player', () => {
			expect(sizeCeiling({ width: 3841, height: 2161 }, wideTracks)).toBe(Infinity)
		})

		it('reads 16:9 rungs before the tracks are known', () => {
			expect(sizeCeiling({ width: 1920, height: 1080 }, [])).toBe(1080)
		})

		describe('in a wide 1920x662 player', () => {
			const wide = { width: 1920, height: 662 }

			it('caps a 2.39:1 film at the 1080p that fills its width', () => {
				// 1280x536 (720p) would leave the film upscaled from 536 to 803 lines.
				expect(sizeCeiling(wide, filmTracks)).toBe(1080)
			})

			it('caps a 16:9 video at the 720p that fills its height', () => {
				expect(sizeCeiling(wide, wideTracks)).toBe(720)
			})

			it('caps a vertical short at the 480p that fills its height', () => {
				// 480x854 is the smallest short frame reaching 662 lines.
				expect(sizeCeiling(wide, shortTracks)).toBe(480)
			})
		})

		describe('fullscreen on a 3440x1440 (21:9) monitor', () => {
			const ultrawide = { width: 3440, height: 1440 }

			it('caps a 2.39:1 film at the 2160p that fills it', () => {
				// 2560x1072 (1440p) is narrower than the screen.
				expect(sizeCeiling(ultrawide, cinemaTracks)).toBe(2160)
			})

			it('caps a 16:9 video at the 1440p that fills its height', () => {
				expect(sizeCeiling(ultrawide, wideTracks)).toBe(1440)
			})

			it('caps a vertical short at the 1080p that fills its height', () => {
				// 1080x1920 is the smallest short frame reaching 1440 lines.
				expect(sizeCeiling(ultrawide, shortTracks)).toBe(1080)
			})
		})
	})

	describe('qualityBounds', () => {
		it('keeps a preference below the caps', () => {
			expect(
				qualityBounds({ ...auto, preference: '240p', viewing: { ...uncapped, autoplayed: true } }),
			).toEqual({ floor: 144, ceiling: 240 })
		})

		it('caps a preference above the caps', () => {
			expect(
				qualityBounds({ ...auto, preference: '1080p', viewing: { ...uncapped, hiddenLong: true } }),
			).toEqual({ floor: 144, ceiling: 360 })
		})

		it('keeps the decode cap when it is lower', () => {
			expect(
				qualityBounds({ ...auto, decodeCeiling: 479, viewing: { ...uncapped, autoplayed: true } }),
			).toEqual({ floor: 144, ceiling: 479 })
		})

		it('keeps the startup cap when it is lower', () => {
			expect(
				qualityBounds({
					...auto,
					startupCeiling: 480,
					viewing: { ...uncapped, element: { width: 1920, height: 1080 } },
				}),
			).toEqual({ floor: 144, ceiling: 480 })
		})

		it('holds the minimum above a cap', () => {
			const bounds = qualityBounds({
				...auto,
				minimum: 720,
				viewing: { ...uncapped, hiddenLong: true },
			})

			expect(abrRestrictions(wideTracks, bounds)).toEqual({ minHeight: 720, maxHeight: 720 })
		})

		it('leaves a manual pick to the minimum alone', () => {
			expect(
				qualityBounds({
					...auto,
					manual: true,
					minimum: 240,
					viewing: {
						hiddenLong: true,
						autoplayed: true,
						element: { width: 640, height: 360 },
						elsewhere: false,
					},
				}),
			).toEqual({ floor: 240, ceiling: Infinity })
		})

		it('pins max to the best level whatever the caps', () => {
			expect(
				qualityBounds({
					...auto,
					preference: 'max',
					viewing: {
						hiddenLong: true,
						autoplayed: true,
						element: { width: 640, height: 360 },
						elsewhere: false,
					},
				}),
			).toEqual({ floor: 2160, ceiling: Infinity })
		})

		describe('mapped through the tracks', () => {
			it('gives a 640x360 player at DPR 1 the 480p track', () => {
				const bounds = qualityBounds({
					...auto,
					viewing: { ...uncapped, element: { width: 640, height: 360 } },
				})

				expect(abrRestrictions(wideTracks, bounds)).toEqual({ minHeight: 144, maxHeight: 480 })
			})

			it("gives a 2.39:1 film in a 1920x1080 player its 1080p tracks, which fill the player's width", () => {
				const bounds = qualityBounds({
					...auto,
					tracks: filmTracks,
					viewing: { ...uncapped, element: { width: 1920, height: 1080 } },
				})

				// 2048x858 and 1920x804 are both 1080p.
				expect(abrRestrictions(filmTracks, bounds)).toEqual({ minHeight: 128, maxHeight: 858 })
			})

			it('gives a 2.39:1 film in a small player its 480p track', () => {
				const bounds = qualityBounds({
					...auto,
					tracks: filmTracks,
					viewing: { ...uncapped, element: { width: 640, height: 360 } },
				})

				expect(abrRestrictions(filmTracks, bounds)).toEqual({ minHeight: 128, maxHeight: 358 })
			})

			it('gives a short in a 360x640 player at DPR 3 its 1080p track', () => {
				const bounds = qualityBounds({
					...auto,
					tracks: shortTracks,
					viewing: { ...uncapped, element: { width: 360 * 3, height: 640 * 3 } },
				})

				expect(abrRestrictions(shortTracks, bounds)).toEqual({ minHeight: 144, maxHeight: 1080 })
			})

			it('gives a short in a 640x360 player its 480p track', () => {
				const bounds = qualityBounds({
					...auto,
					tracks: shortTracks,
					viewing: { ...uncapped, element: { width: 640, height: 360 } },
				})

				// 360x640 reaches the player's 360 lines; the 480p floor lets in 608x1080, a short's 480p.
				expect(abrRestrictions(shortTracks, bounds)).toEqual({ minHeight: 144, maxHeight: 608 })
			})
		})
	})
})
