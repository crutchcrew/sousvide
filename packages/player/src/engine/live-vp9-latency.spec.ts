import { describe, expect, it } from 'bun:test'

import { holdLiveVp9 } from './live-vp9-latency'

describe('holdLiveVp9', () => {
	it('holds when the median first-byte wait exceeds the segment share', () => {
		expect(holdLiveVp9(false, [1.1, 0.9, 1], 2)).toBe(true)
	})

	it('releases when the median first-byte wait leaves enough headroom', () => {
		expect(holdLiveVp9(true, [0.05, 0.1, 0.08], 2)).toBe(false)
	})

	it.each([false, true])('keeps the previous state %s between thresholds', (held) => {
		expect(holdLiveVp9(held, [0.3, 0.45, 0.6], 2)).toBe(held)
	})

	it.each([false, true])('keeps the previous state %s at either threshold', (held) => {
		expect(holdLiveVp9(held, [0.3, 0.3, 0.3], 2)).toBe(held)
		expect(holdLiveVp9(held, [0.6, 0.6, 0.6], 2)).toBe(held)
	})

	it.each([false, true])('ignores fewer than three samples when held is %s', (held) => {
		expect(holdLiveVp9(held, [], 2)).toBe(held)
		expect(holdLiveVp9(held, [1.1], 2)).toBe(held)
		expect(holdLiveVp9(held, [0.05, 0.05], 2)).toBe(held)
	})

	it('uses the median so one outlier does not flip the state', () => {
		expect(holdLiveVp9(false, [0.05, 10, 0.05], 2)).toBe(false)
		expect(holdLiveVp9(true, [1.1, 0, 1.1], 2)).toBe(true)
	})

	it('averages the middle pair of an even window', () => {
		expect(holdLiveVp9(false, [0.05, 0.1, 0.4, 1, 1.1, 1.2], 2)).toBe(true)
	})

	it('scales the thresholds with the segment length', () => {
		expect(holdLiveVp9(false, [1, 1, 1], 5)).toBe(false)
		expect(holdLiveVp9(true, [0.5, 0.5, 0.5], 5)).toBe(false)
	})
})
