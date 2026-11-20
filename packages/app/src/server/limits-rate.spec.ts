import { describe, expect, it } from 'bun:test'

import { createRateLimiter } from './limits'

const rule = { capacity: 3, refillPerSec: 1 }

function setup() {
	let time = 0

	return { limiter: createRateLimiter(() => time), advance: (ms: number) => (time += ms) }
}

describe('createRateLimiter', () => {
	it('allows a burst up to capacity, then reports retry-after', () => {
		const { limiter } = setup()

		for (let i = 0; i < 3; i += 1) {
			expect(limiter.take('a', rule, 'group')).toEqual({ allowed: true })
		}

		expect(limiter.take('a', rule, 'group')).toEqual({ allowed: false, retryAfter: 1 })
	})

	it('refills over time and never above capacity', () => {
		const { limiter, advance } = setup()

		for (let i = 0; i < 3; i += 1) {
			limiter.take('a', rule, 'group')
		}

		advance(1000)
		expect(limiter.take('a', rule, 'group')).toEqual({ allowed: true })
		expect(limiter.take('a', rule, 'group')).toMatchObject({ allowed: false })
		advance(60_000)

		for (let i = 0; i < 3; i += 1) {
			expect(limiter.take('a', rule, 'group')).toEqual({ allowed: true })
		}

		expect(limiter.take('a', rule, 'group')).toMatchObject({ allowed: false })
	})

	it('rounds retry-after up for slow refills', () => {
		const { limiter } = setup()
		const slow = { capacity: 1, refillPerSec: 1 / 60 }
		limiter.take('a', slow, 'group')
		expect(limiter.take('a', slow, 'group')).toEqual({ allowed: false, retryAfter: 60 })
	})

	it('keys are independent', () => {
		const { limiter } = setup()

		for (let i = 0; i < 3; i += 1) {
			limiter.take('a', rule, 'group')
		}

		expect(limiter.take('b', rule, 'group')).toEqual({ allowed: true })
	})

	it('sweeps idle buckets without changing behaviour', () => {
		const { limiter, advance } = setup()
		limiter.take('a', rule, 'group')
		advance(120_000)
		limiter.take('b', rule, 'group')
		expect(limiter.take('a', rule, 'group')).toEqual({ allowed: true })
	})

	it('stays within its bucket cap and limits new keys instead of evicting active ones', () => {
		const limiter = createRateLimiter(() => 0, 100)

		for (let i = 0; i < 10_000; i += 1) {
			limiter.take(`k${i}`, rule, 'group')
		}

		expect(limiter.size).toBe(100)
		expect(limiter.take('new', rule, 'group')).toMatchObject({ allowed: false })
		expect(limiter.take('k0', rule, 'group')).toEqual({ allowed: true })
	})

	it('a flood of distinct keys does not reset an exhausted bucket', () => {
		const limiter = createRateLimiter(() => 0, 100)

		for (let i = 0; i < 3; i += 1) {
			limiter.take('victim', rule, 'group')
		}

		for (let i = 0; i < 10_000; i += 1) {
			limiter.take(`k${i}`, rule, 'group')
		}

		expect(limiter.take('victim', rule, 'group')).toMatchObject({ allowed: false })
	})

	it('takes new keys again once active buckets refill', () => {
		const { limiter, advance } = setup()
		const small = createRateLimiter(() => advance(0), 2)
		small.take('a', rule, 'group')
		small.take('b', rule, 'group')
		expect(small.take('c', rule, 'group')).toMatchObject({ allowed: false })
		advance(10_000)
		expect(small.take('c', rule, 'group')).toEqual({ allowed: true })
		expect(limiter.size).toBe(0)
	})
})
