import { describe, expect, it } from 'bun:test'

import { safeNextPath } from './next-path'

describe('safeNextPath', () => {
	it('keeps same-origin paths with their query', () => {
		expect(safeNextPath('/watch?v=abc')).toBe('/watch?v=abc')
		expect(safeNextPath('/a/b')).toBe('/a/b')
	})

	it('falls back to / for empty, relative, scheme-relative and backslash forms', () => {
		for (const value of [
			null,
			undefined,
			'',
			'evil.com',
			'//evil.com',
			String.raw`/\evil.com`,
			String.raw`/a\b`,
		]) {
			expect(safeNextPath(value)).toBe('/')
		}
	})

	it('falls back to / for control characters', () => {
		expect(safeNextPath('/a\nb')).toBe('/')
	})

	it('falls back to / when normalization leaves a scheme-relative path', () => {
		for (const value of ['/.//evil.com', '/a/..//evil.com', '/%2e%2e//evil.com']) {
			expect(safeNextPath(value)).toBe('/')
		}
	})

	it('leaves encoded slashes encoded, so they stay a single path segment', () => {
		expect(safeNextPath('/./%2F%2Fevil.com')).toBe('/%2F%2Fevil.com')
	})
})
