import { describe, expect, it } from 'bun:test'

import { hiddenCapApplies, viewingCeiling } from './quality-caps'

describe('quality-caps', () => {
	/* Visible, chosen and unmeasured: no cap applies. */
	const uncapped = { hiddenLong: false, autoplayed: false, element: null, elsewhere: false }

	/* No tracks: the size cap reads the 16:9 rungs that stand in for them. */
	describe('viewingCeiling', () => {
		it('caps nothing while the picture is visible, unmeasured and chosen', () => {
			expect(viewingCeiling(uncapped, [])).toBe(Infinity)
		})

		it('caps a page hidden for a minute at 360p', () => {
			expect(viewingCeiling({ ...uncapped, hiddenLong: true }, [])).toBe(360)
		})

		it('caps an autoplayed video at 720p', () => {
			expect(viewingCeiling({ ...uncapped, autoplayed: true }, [])).toBe(720)
		})

		it('caps a 1920x1080 player at 1080p', () => {
			expect(viewingCeiling({ ...uncapped, element: { width: 1920, height: 1080 } }, [])).toBe(1080)
		})

		it('keeps the lowest cap', () => {
			expect(
				viewingCeiling(
					{
						hiddenLong: true,
						autoplayed: true,
						element: { width: 3840, height: 2160 },
						elsewhere: false,
					},
					[],
				),
			).toBe(360)
		})

		it('caps nothing in picture-in-picture, AirPlay or a cast', () => {
			expect(
				viewingCeiling(
					{
						hiddenLong: true,
						autoplayed: true,
						element: { width: 640, height: 360 },
						elsewhere: true,
					},
					[],
				),
			).toBe(Infinity)
		})
	})

	describe('hiddenCapApplies', () => {
		const hidden = { manual: false, preference: 'auto', viewing: { ...uncapped, hiddenLong: true } }

		it('applies to Auto once the page has been hidden a minute', () => {
			expect(hiddenCapApplies(hidden)).toBe(true)
		})

		it.each([
			['a visible page', { viewing: uncapped }],
			['picture-in-picture', { viewing: { ...hidden.viewing, elsewhere: true } }],
			['a manual pick', { manual: true }],
			['max', { preference: 'max' }],
		])('does not apply to %s', (_name, overrides) => {
			expect(hiddenCapApplies({ ...hidden, ...overrides })).toBe(false)
		})
	})
})
