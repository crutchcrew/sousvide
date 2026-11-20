import { describe, expect, it } from 'bun:test'

import { seedHash } from './seed-hash'

describe('seedHash', () => {
	it('gives the same value for the same seed', () => {
		expect(seedHash('Road trip mix')).toBe(seedHash('Road trip mix'))
	})

	it('gives different values for different seeds', () => {
		expect(seedHash('Road trip mix')).not.toBe(seedHash('Study sessions'))
	})

	it('matches the reference FNV-1a 32-bit values', () => {
		expect({
			empty: seedHash(''),
			letterA: seedHash('a'),
		}).toEqual({
			empty: 2_166_136_261,
			letterA: 3_826_002_220,
		})
	})

	it('returns an unsigned 32-bit integer', () => {
		const hash = seedHash('Road trip mix')

		expect(Number.isInteger(hash)).toBe(true)
		expect(hash).toBeGreaterThanOrEqual(0)
		expect(hash).toBeLessThanOrEqual(4_294_967_295)
	})
})
