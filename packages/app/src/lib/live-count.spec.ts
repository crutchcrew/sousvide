import { describe, expect, it } from 'bun:test'

import { isLiveCountDue, liveCountLabel, pageLiveCount } from './live-count'

describe('live count helpers', () => {
	describe('liveCountLabel', () => {
		it.each([
			[1, '1 channel live'],
			[2, '2 channels live'],
			[0, '0 channels live'],
		])('names %d as "%s"', (count, label) => {
			expect(liveCountLabel(count)).toBe(label)
		})
	})

	describe('isLiveCountDue', () => {
		it('is due once the gap has passed', () => {
			expect(isLiveCountDue(40_000, 10_000, 30_000)).toBe(true)
		})

		it('is due when nothing has been counted yet', () => {
			expect(isLiveCountDue(1000, null, 30_000)).toBe(true)
		})

		it('is not due inside the gap', () => {
			expect(isLiveCountDue(39_999, 10_000, 30_000)).toBe(false)
		})
	})

	describe('pageLiveCount', () => {
		it.each([
			['3', 3],
			['0', 0],
			['', null],
			['-1', null],
			['1.5', null],
			['many', null],
			[undefined, null],
		])('reads %j as %j', (declared, count) => {
			expect(pageLiveCount({ dataset: { liveChannels: declared } })).toBe(count)
		})

		it('is null without an element', () => {
			expect(pageLiveCount(null)).toBeNull()
		})
	})
})
