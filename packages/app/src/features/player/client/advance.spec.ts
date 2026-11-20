import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'

import { ADVANCE_EXPIRES_MS, markAdvance, takeAdvance } from './advance'

describe('advance', () => {
	const start = new Date('2026-11-16T12:00:00Z')

	beforeEach(() => {
		setSystemTime(start)
	})

	afterEach(() => {
		setSystemTime()
	})

	it('marks the video an advance navigates to', () => {
		markAdvance('abcdefghijk')
		expect(takeAdvance('abcdefghijk')).toBe(true)
	})

	it('marks a start only once', () => {
		markAdvance('abcdefghijk')
		takeAdvance('abcdefghijk')
		expect(takeAdvance('abcdefghijk')).toBe(false)
	})

	it('drops the mark when another video starts first', () => {
		markAdvance('abcdefghijk')
		takeAdvance('bcdefghijkl')
		expect(takeAdvance('abcdefghijk')).toBe(false)
	})

	it('marks a start just within the expiry', () => {
		markAdvance('abcdefghijk')
		setSystemTime(new Date(start.getTime() + ADVANCE_EXPIRES_MS - 1))
		expect(takeAdvance('abcdefghijk')).toBe(true)
	})

	it('ignores a mark nobody took within the expiry', () => {
		markAdvance('abcdefghijk')
		setSystemTime(new Date(start.getTime() + ADVANCE_EXPIRES_MS))
		expect(takeAdvance('abcdefghijk')).toBe(false)
	})
})
