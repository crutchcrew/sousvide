import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import { decodePublished } from './comments'

describe('decodePublished', () => {
	afterEach(() => {
		setSystemTime()
	})

	it('measures the relative text from the fetch and ignores the edited marker', () => {
		const fetchedAt = new Date('2026-06-15T12:00:00Z')

		expect(decodePublished('2 days ago', fetchedAt)?.toISOString()).toBe('2026-06-13T12:00:00.000Z')
		expect(decodePublished('3 years ago (edited)', fetchedAt)?.toISOString()).toBe(
			'2023-06-15T12:00:00.000Z',
		)
	})

	it('defaults to now and returns null for a text it cannot decode', () => {
		setSystemTime(new Date('2026-06-15T12:00:00Z'))

		expect(decodePublished('8 seconds ago')?.toISOString()).toBe('2026-06-15T11:59:52.000Z')
		expect(decodePublished('a while back')).toBeNull()
		expect(decodePublished('')).toBeNull()
	})
})
