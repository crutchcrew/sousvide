import { describe, expect, it } from 'bun:test'

import { formatCompact, formatDate, formatShortAge, formatWatchers } from './format'

describe('format', () => {
	describe('formatShortAge', () => {
		const now = Date.UTC(2026, 0, 15, 12)

		it.each([
			['minute', 5 * 60_000, '5m ago'],
			['hour', 3 * 3_600_000, '3h ago'],
			['day', 3 * 86_400_000, '3d ago'],
			['week', 2 * 604_800_000, '2w ago'],
			['month', 5 * 2_592_000_000, '5mo ago'],
			['year', 2 * 31_536_000_000, '2y ago'],
		])('abbreviates a past %s', (_unit, ago, expected) => {
			expect(formatShortAge(now - ago, now)).toBe(expected)
		})

		it('rounds the amount to the nearest whole unit', () => {
			expect(formatShortAge(now - 2.4 * 3_600_000, now)).toBe('2h ago')
			expect(formatShortAge(now - 2.6 * 3_600_000, now)).toBe('3h ago')
		})

		it('reads yesterday as 1d and last week as 1w', () => {
			expect(formatShortAge(now - 86_400_000, now)).toBe('1d ago')
			expect(formatShortAge(now - 604_800_000, now)).toBe('1w ago')
		})

		it('tells months from minutes', () => {
			expect(formatShortAge(now - 2_592_000_000, now)).toBe('1mo ago')
			expect(formatShortAge(now - 60_000, now)).toBe('1m ago')
		})

		it('prefixes a future value with in', () => {
			expect(formatShortAge(now + 2 * 3_600_000, now)).toBe('in 2h')
		})

		it('says just now within a minute either way', () => {
			expect(formatShortAge(now - 59_000, now)).toBe('just now')
			expect(formatShortAge(now + 59_000, now)).toBe('just now')
		})
	})

	describe('formatDate', () => {
		const timestamp = Date.UTC(2026, 2, 5, 18, 30)

		it('formats the date in UTC', () => {
			expect(formatDate(timestamp)).toBe('Mar 5, 2026')
		})

		it('adds hours and minutes on request', () => {
			// ICU versions differ in the separator between the date and the time
			expect(formatDate(timestamp, { time: true })).toMatch(/^Mar 5, 2026\D+6:30\sPM$/u)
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
			expect(formatCompact(count)).toBe(expected)
		})
	})

	describe('formatWatchers', () => {
		it('compacts large counts with watching suffix', () => {
			expect(formatWatchers(1200)).toBe('1.2K watching')
			expect(formatWatchers(50)).toBe('50 watching')
		})
	})
})
