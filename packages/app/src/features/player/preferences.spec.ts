import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { resolveSponsorBlockPreferences } from '#/lib/sponsorblock'
import { firstValidationMessage } from '#/server/validation'

import { playerPreferencesForm, postedSponsorBlockCategories } from './preferences'

describe('playerPreferencesForm', () => {
	it('coerces seekStep from form data and strips extra fields', () => {
		expect(
			playerPreferencesForm({
				seekStep: '15',
				quality: 'auto',
				cellularQuality: 'max',
				minimumQuality: '144p',
				extra: true,
			}),
		).toEqual({ seekStep: 15, quality: 'auto', cellularQuality: 'max', minimumQuality: '144p' })
	})

	it('rejects seekStep values outside the original integer and multiple constraints', () => {
		for (const seekStep of ['4', '17', '61', '5.5', 'not-a-number']) {
			const result = playerPreferencesForm({
				seekStep,
				quality: 'auto',
				cellularQuality: 'max',
				minimumQuality: '144p',
			})

			expect(result).toBeInstanceOf(type.errors)
		}
	})

	it('retains the original integer and divisibility messages', () => {
		const result = playerPreferencesForm({
			seekStep: '5.5',
			quality: 'auto',
			cellularQuality: 'max',
			minimumQuality: '144p',
		})

		expect(result).toBeInstanceOf(type.errors)

		if (result instanceof type.errors) {
			expect(firstValidationMessage(result)).toBe('Invalid input: expected int, received number')
		}
	})

	it('prioritizes integer errors over range errors', () => {
		for (const seekStep of ['4.5', '61.5']) {
			const result = playerPreferencesForm({
				seekStep,
				quality: 'auto',
				cellularQuality: 'max',
				minimumQuality: '144p',
			})

			expect(result).toBeInstanceOf(type.errors)

			if (result instanceof type.errors) {
				expect(firstValidationMessage(result)).toBe('Invalid input: expected int, received number')
			}
		}
	})

	it('prioritizes range errors over divisibility errors', () => {
		for (const [seekStep, message] of [
			['3', 'Too small: expected number to be >=5'],
			['62', 'Too big: expected number to be <=60'],
		]) {
			const result = playerPreferencesForm({
				seekStep,
				quality: 'auto',
				cellularQuality: 'max',
				minimumQuality: '144p',
			})

			expect(result).toBeInstanceOf(type.errors)

			if (result instanceof type.errors) {
				expect(firstValidationMessage(result)).toBe(message)
			}
		}
	})

	it('retains the original minimum message for an empty seek step', () => {
		const result = playerPreferencesForm({
			seekStep: '',
			quality: 'auto',
			cellularQuality: 'max',
			minimumQuality: '144p',
		})

		expect(result).toBeInstanceOf(type.errors)

		if (result instanceof type.errors) {
			expect(firstValidationMessage(result)).toBe('Too small: expected number to be >=5')
		}
	})

	it('coerces the per-category checkbox fields and the hover switch to booleans', () => {
		const result = playerPreferencesForm({
			seekStep: '10',
			quality: 'auto',
			cellularQuality: 'max',
			minimumQuality: '144p',
			showDislikes: 'false',
			sponsorblockSegmentsOnHover: 'true',
			sponsorblock_sponsor_segment: 'true',
			sponsorblock_sponsor_button: 'false',
		})

		expect(result).toMatchObject({
			showDislikes: false,
			sponsorblockSegmentsOnHover: true,
			sponsorblock_sponsor_segment: true,
			sponsorblock_sponsor_button: false,
		})
	})

	it('rejects a category field that is not true or false', () => {
		const result = playerPreferencesForm({
			seekStep: '10',
			quality: 'auto',
			cellularQuality: 'max',
			minimumQuality: '144p',
			sponsorblock_sponsor_button: 'skip',
		})

		expect(result).toBeInstanceOf(type.errors)
	})

	describe('postedSponsorBlockCategories', () => {
		it('keeps the unposted field from the current choice and leaves other categories out', () => {
			const current = {
				...resolveSponsorBlockPreferences(),
				sponsor: { segment: false, button: true },
			}

			expect(postedSponsorBlockCategories({ sponsorblock_sponsor_segment: true }, current)).toEqual(
				{
					sponsor: { segment: true, button: true },
				},
			)
		})
	})
})
