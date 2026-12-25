import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import { decodeDate } from './decode-date'

const now = new Date('2026-10-19T12:30:00Z')

// Spec/invidious/utils_spec.cr at 57cc097: all short and long relative-date cases.
const cases: [string, number][] = [
	['1s', 1],
	['2min', 120],
	['3h', 10_800],
	['4d', 345_600],
	['5w', 3_024_000],
	['55s', 55],
	['44min', 2640],
	['22hr', 79_200],
	['1day', 86_400],
	['2days', 172_800],
	['3wk', 1_814_400],
	['1 second', 1],
	['1 minute', 60],
	['1 hour', 3600],
	['1 day', 86_400],
	['1 week', 604_800],
	['5 seconds', 5],
	['17 minutes', 1020],
	['23 hours', 82_800],
	['3 days', 259_200],
	['2 weeks', 1_209_600],
]

describe('decode-date', () => {
	afterEach(() => {
		setSystemTime()
	})

	it.each(cases)('relative %s ago', (text, seconds) => {
		setSystemTime(now)
		expect(decodeDate(`${text} ago`)).toBe(now.getTime() / 1000 - seconds)
	})

	it.each([
		['6mo', '2026-04-19'],
		['7y', '2019-10-19'],
		['11mo', '2025-11-19'],
		['11yr', '2015-10-19'],
		['1 month', '2026-09-19'],
		['1 year', '2025-10-19'],
		['9 months', '2026-01-19'],
		['8 years', '2018-10-19'],
	])('calendar %s ago', (text, date) => {
		setSystemTime(now)
		expect(decodeDate(`${text} ago`)).toBe(Date.parse(`${date}T12:30:00Z`) / 1000)
	})

	it.each([
		['today', now.getTime() / 1000],
		['yesterday', now.getTime() / 1000 - 86_400],
		['2020', Date.parse('2020-01-01Z') / 1000],
		['Jul 10, 2000', Date.parse('2000-07-10Z') / 1000],
		['', 0],
		['unavailable', 0],
	])('absolute or fallback %s', (text, expected) => {
		setSystemTime(now)
		expect(decodeDate(text)).toBe(expected)
	})

	it('measures a relative text from the given reference instead of the clock', () => {
		setSystemTime(new Date('2030-01-01T00:00:00Z'))
		expect(decodeDate('3 days ago', now)).toBe(now.getTime() / 1000 - 259_200)
		expect(decodeDate('1 year ago', now)).toBe(Date.parse('2025-10-19T12:30:00Z') / 1000)
		expect(now.toISOString()).toBe('2026-10-19T12:30:00.000Z')
	})

	it('calendar subtraction clamps month end', () => {
		setSystemTime(new Date('2024-03-31T00:00:00Z'))
		expect(decodeDate('1 month ago')).toBe(Date.parse('2024-02-29Z') / 1000)
	})
})
