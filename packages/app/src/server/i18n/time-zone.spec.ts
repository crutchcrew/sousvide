import { describe, expect, it } from 'bun:test'

import { inLocale } from '#tests/helpers/locale'

import { formatDate, formatPublished } from './format'
import { getTimeZone, resolveTimeZone } from './time-zone'

describe('request time zone', () => {
	it.each([
		['Asia/Tokyo', 'Asia/Tokyo'],
		[null, 'UTC'],
		['', 'UTC'],
		['Mars/Olympus', 'UTC'],
		['+03:00', 'UTC'],
	])('resolves %j to %s', (name, zone) => {
		expect(resolveTimeZone(name)).toBe(zone)
	})

	it('dates an instant by the viewer’s calendar, and by UTC until the browser has said its zone', () => {
		const lateEvening = Date.UTC(2026, 2, 5, 23, 30)

		expect(inLocale('en', () => formatDate(lateEvening), 'Asia/Tokyo')).toBe('Mar 6, 2026')
		expect(inLocale('en', () => formatDate(lateEvening))).toBe('Mar 5, 2026')
	})

	it('keeps a publish date that is a day without a time', () => {
		const zone = 'America/Los_Angeles'

		expect(inLocale('en', () => formatPublished('2026-03-05'), zone)).toBe('Mar 5, 2026')
		expect(inLocale('en', () => formatPublished('2026-03-05T02:00:00Z'), zone)).toBe('Mar 4, 2026')
		// Midnight in UTC, but with a time
		expect(inLocale('en', () => formatPublished('2026-03-05T16:00:00-08:00'), zone)).toBe(
			'Mar 5, 2026',
		)
	})

	it('gives no date for a publish date it can’t read', () => {
		expect(inLocale('en', () => formatPublished('soon'))).toBeNull()
	})

	it('keeps overlapping requests apart', async () => {
		const zones = ['Asia/Tokyo', 'Europe/Berlin', 'Asia/Tokyo']

		const seen = await Promise.all(
			zones.map(async (zone) =>
				inLocale(
					'en',
					async () => {
						await Promise.resolve()

						return getTimeZone()
					},
					zone,
				),
			),
		)

		expect(seen).toEqual(zones)
	})
})
