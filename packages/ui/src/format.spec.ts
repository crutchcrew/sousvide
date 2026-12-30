import { describe, expect, it } from 'bun:test'

import {
	formatCompact,
	formatCountdown,
	formatDate,
	formatShortAge,
	formatSpokenDuration,
} from './format'

describe('format', () => {
	const now = Date.UTC(2026, 0, 15, 12)

	describe('formatShortAge', () => {
		it.each([
			['minute', 5 * 60_000, '5m ago'],
			['hour', 3 * 3_600_000, '3h ago'],
			['day', 3 * 86_400_000, '3d ago'],
			['week', 2 * 604_800_000, '2w ago'],
			['month', 5 * 2_592_000_000, '5mo ago'],
			['year', 2 * 31_536_000_000, '2y ago'],
		])('abbreviates a past %s', (_unit, ago, expected) => {
			expect(formatShortAge(now - ago, 'en', now)).toBe(expected)
		})

		it('rounds the amount to the nearest whole unit', () => {
			expect(formatShortAge(now - 2.4 * 3_600_000, 'en', now)).toBe('2h ago')
			expect(formatShortAge(now - 2.6 * 3_600_000, 'en', now)).toBe('3h ago')
		})

		it('reads yesterday as 1d and last week as 1w', () => {
			expect(formatShortAge(now - 86_400_000, 'en', now)).toBe('1d ago')
			expect(formatShortAge(now - 604_800_000, 'en', now)).toBe('1w ago')
		})

		it('tells months from minutes', () => {
			expect(formatShortAge(now - 2_592_000_000, 'en', now)).toBe('1mo ago')
			expect(formatShortAge(now - 60_000, 'en', now)).toBe('1m ago')
		})

		it('prefixes a future value with in', () => {
			expect(formatShortAge(now + 2 * 3_600_000, 'en', now)).toBe('in 2h')
		})

		it('says just now within a minute either way', () => {
			expect(formatShortAge(now - 59_000, 'en', now)).toBe('just now')
			expect(formatShortAge(now + 59_000, 'en', now)).toBe('just now')
		})
	})

	it.each([
		['de', 'vor 3 Std.'],
		['ru', '3 ч назад'],
	])('writes an age in %s as a phrase, not as a signed number', (locale, expected) => {
		expect(formatShortAge(now - 3 * 3_600_000, locale, now)).toBe(expected)
	})

	describe('formatDate', () => {
		const timestamp = Date.UTC(2026, 2, 5, 18, 30)

		it.each([
			['en', 'UTC', 'Mar 5, 2026'],
			['de', 'UTC', '5. März 2026'],
			['en', 'Asia/Tokyo', 'Mar 6, 2026'],
		])('writes the date in %s for %s', (locale, timeZone, expected) => {
			expect(formatDate(timestamp, locale, { timeZone })).toBe(expected)
		})
	})

	describe('formatCountdown', () => {
		it.each([
			['en', 26.5 * 3_600_000, '1 day, 2 hours'],
			['en', 61 * 60_000, '1 hour, 1 minute'],
			// One unit: the word between two depends on the platform's ICU
			['de', 24 * 3_600_000, '1 Tag'],
			['en', 59_000, null],
			['en', -5000, null],
		])('writes a wait in %s of %d ms', (locale, wait, expected) => {
			expect(formatCountdown(now + wait, locale, now)).toBe(expected)
		})
	})

	describe('formatSpokenDuration', () => {
		it.each([
			[3723, 'en', '1 hour, 2 minutes, 3 seconds'],
			[60.9, 'en', '1 minute'],
			[0, 'en', '0 seconds'],
			[3723, 'fr', '1 heure, 2 minutes et 3 secondes'],
		])('says %d seconds in %s', (seconds, locale, expected) => {
			// ICU puts no-break spaces inside some languages' units
			expect(formatSpokenDuration(seconds, locale).replaceAll(/\s/gu, ' ')).toBe(expected)
		})
	})

	describe('formatCompact', () => {
		it.each([
			[999, '999'],
			[1234, '1.2K'],
			[12_345, '12.3K'],
			[99_900, '99.9K'],
			[99_999, '100K'],
			[123_456, '123K'],
			[999_499, '999K'],
			[999_999, '1M'],
			[1_234_567, '1.2M'],
			[123_456_789, '123.5M'],
		])('formats %d as %s', (count, expected) => {
			expect(formatCompact(count, 'en')).toBe(expected)
		})
	})
})
