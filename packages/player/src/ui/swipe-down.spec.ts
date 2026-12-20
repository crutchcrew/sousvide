import { describe, expect, it } from 'bun:test'

import { classifyDrag } from './swipe-down'

describe('swipe-down', () => {
	describe('classifyDrag', () => {
		it('keeps movements within the slop pending', () => {
			expect(classifyDrag(12, -12, 120)).toBe('pending')
			expect(classifyDrag(-12, 12, 120)).toBe('pending')
		})

		it('leaves a horizontal drag past the slop to the page', () => {
			expect(classifyDrag(40, 5, 120)).toBe('page')
			expect(classifyDrag(-40, 5, 120)).toBe('page')
		})

		it('keeps a vertical drag for the page', () => {
			expect(classifyDrag(3, 40, 150)).toBe('page')
			expect(classifyDrag(3, -40, 150)).toBe('page')
		})

		it('exits fullscreen on a swipe down', () => {
			expect(classifyDrag(10, 100, 300)).toBe('swipe-down')
			// Too slow, too short or too slanted is only a drag for the page.
			expect(classifyDrag(10, 100, 900)).toBe('page')
			expect(classifyDrag(10, 60, 300)).toBe('page')
			expect(classifyDrag(70, 100, 300)).toBe('page')
		})
	})
})
