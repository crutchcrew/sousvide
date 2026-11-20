import { describe, expect, it } from 'bun:test'

import {
	resolveSponsorBlockPreferences,
	SPONSORBLOCK_CATEGORIES,
	SPONSORBLOCK_CATEGORY_INFO,
} from './sponsorblock'

describe('resolveSponsorBlockPreferences', () => {
	describe('without stored choices', () => {
		it('gives every category its default', () => {
			const resolved = resolveSponsorBlockPreferences()

			for (const category of SPONSORBLOCK_CATEGORIES) {
				expect(resolved[category]).toEqual(SPONSORBLOCK_CATEGORY_INFO[category].defaultChoice)
			}
		})

		it('turns only the skip button on for sponsors and draws nothing', () => {
			expect(resolveSponsorBlockPreferences()).toMatchObject({
				sponsor: { segment: false, button: true },
				selfpromo: { segment: false, button: false },
				poi_highlight: { segment: false, button: false },
				exclusive_access: { segment: false, button: true },
			})
		})
	})

	describe('with stored choices', () => {
		it('keeps choices in the two-checkbox shape', () => {
			expect(
				resolveSponsorBlockPreferences({
					sponsor: { segment: true, button: false },
					selfpromo: { segment: true, button: true },
				}),
			).toMatchObject({
				sponsor: { segment: true, button: false },
				selfpromo: { segment: true, button: true },
			})
		})

		it('moves the old single-behaviour strings to the category default', () => {
			expect(
				resolveSponsorBlockPreferences({ sponsor: 'skip', selfpromo: 'show', intro: 'off' }),
			).toMatchObject({
				sponsor: { segment: false, button: true },
				selfpromo: { segment: false, button: false },
				intro: { segment: false, button: true },
			})
		})

		it('falls back to the default for a value that is not a choice', () => {
			expect(resolveSponsorBlockPreferences({ sponsor: 'mute' })).toMatchObject({
				sponsor: { segment: false, button: true },
			})
		})
	})
})
