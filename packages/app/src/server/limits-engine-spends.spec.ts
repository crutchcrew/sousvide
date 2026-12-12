import { describe, expect, it } from 'bun:test'

import { checkLimits, withEngineSpends } from './limits'

describe('keys the engine spent', () => {
	const small = { capacity: 2, refillPerSec: 0.001 }

	function spend(key: string): number | null {
		return checkLimits([key, small, 'user:engine-spent'])
	}

	it('skips each once for the request the engine forwarded, and only there', async () => {
		// The engine spent both tokens of `forwarded` in this process before handing the request over
		expect(spend('user:engine-spent:forwarded')).toBeNull()
		expect(spend('user:engine-spent:forwarded')).toBeNull()

		const inside = await withEngineSpends(new Set(['user:engine-spent:forwarded']), async () => {
			await Promise.resolve()

			return [spend('user:engine-spent:forwarded'), spend('user:engine-spent:forwarded')]
		})

		// The route's own spend is the engine's; a second one in the same request is a second spend
		expect(inside).toEqual([null, 1000])
		// Outside the request nothing is skipped
		expect(spend('user:engine-spent:forwarded')).toBe(1000)
	})

	it('never skips a key the engine didn’t name', () => {
		const inside = withEngineSpends(new Set(['user:engine-spent:other']), () => [
			spend('user:engine-spent:own'),
			spend('user:engine-spent:own'),
			spend('user:engine-spent:own'),
		])

		expect(inside).toEqual([null, null, 1000])
	})
})
