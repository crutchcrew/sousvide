import { describe, expect, it } from 'bun:test'

import { resolveVersion } from './version'

describe('resolveVersion', () => {
	it('strips the v of a release tag', () => {
		expect(resolveVersion('v1.4.0', '0.0.1')).toBe('1.4.0')
		expect(resolveVersion('1.4.0', '0.0.1')).toBe('1.4.0')
	})

	it('falls back to the package version', () => {
		expect(resolveVersion(undefined, '0.0.1')).toBe('0.0.1')
		expect(resolveVersion('  ', '0.0.1')).toBe('0.0.1')
	})
})
