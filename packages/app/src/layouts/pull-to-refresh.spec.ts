import { describe, expect, it } from 'bun:test'

import {
	MAX_PULL_PX,
	PULL_SLOP_PX,
	classifyPull,
	pullOffset,
	reachesRefresh,
	refreshesOn,
} from './pull-to-refresh'

describe('pull-to-refresh', () => {
	describe('classifyPull', () => {
		it('waits while the touch stays within the slop', () => {
			expect(classifyPull(PULL_SLOP_PX, -PULL_SLOP_PX)).toBe('pending')
			expect(classifyPull(-PULL_SLOP_PX, PULL_SLOP_PX)).toBe('pending')
		})

		it('takes a drag down as a pull, even a slightly slanted one', () => {
			expect(classifyPull(0, 20)).toBe('pull')
			expect(classifyPull(15, 20)).toBe('pull')
			expect(classifyPull(20, 20)).toBe('pull')
		})

		it('leaves a drag up to scroll the page', () => {
			expect(classifyPull(0, -30)).toBe('ignore')
		})

		it('leaves a mostly sideways drag to what is under the finger', () => {
			expect(classifyPull(30, 12)).toBe('ignore')
			expect(classifyPull(-30, 12)).toBe('ignore')
		})
	})

	describe('pullOffset', () => {
		it('starts from zero once the slop is crossed', () => {
			expect(pullOffset(-40)).toBe(0)
			expect(pullOffset(0)).toBe(0)
			expect(pullOffset(PULL_SLOP_PX)).toBe(0)
			expect(pullOffset(PULL_SLOP_PX + 10)).toBeGreaterThan(0)
		})

		it('moves less than the finger and never past the cap', () => {
			expect(pullOffset(110)).toBeLessThan(100)
			expect(pullOffset(1000)).toBe(MAX_PULL_PX)
		})
	})

	describe('reachesRefresh', () => {
		it('refreshes only once the indicator is far enough down', () => {
			expect(reachesRefresh(pullOffset(40))).toBe(false)
			expect(reachesRefresh(pullOffset(150))).toBe(true)
			expect(reachesRefresh(MAX_PULL_PX)).toBe(true)
		})
	})

	describe('refreshesOn', () => {
		it('covers every page but the watch page', () => {
			expect(refreshesOn('/')).toBe(true)
			expect(refreshesOn('/feed/history')).toBe(true)
			expect(refreshesOn('/watch')).toBe(false)
			expect(refreshesOn('/watch/')).toBe(false)
			expect(refreshesOn('/watchlist')).toBe(true)
		})
	})
})
