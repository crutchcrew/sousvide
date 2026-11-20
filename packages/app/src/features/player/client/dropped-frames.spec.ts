import { describe, expect, it } from 'bun:test'

import { frameVerdict } from './dropped-frames'

describe('frameVerdict', () => {
	const previous = { dropped: 10, total: 1000, height: 2160 }

	it('is behind when a sixth of the frames since the last sample dropped', () => {
		expect(frameVerdict(previous, { dropped: 30, total: 1120, height: 2160 })).toBe('behind')
	})

	it('is smooth below the threshold', () => {
		expect(frameVerdict(previous, { dropped: 20, total: 1120, height: 2160 })).toBe('smooth')
	})

	it('is unknown when the size on screen changed between the samples', () => {
		expect(frameVerdict(previous, { dropped: 60, total: 1120, height: 1440 })).toBe('unknown')
	})

	it('is unknown when too few frames played to judge', () => {
		expect(frameVerdict(previous, { dropped: 20, total: 1010, height: 2160 })).toBe('unknown')
	})
})
