import { describe, expect, it } from 'bun:test'

import { DRAG_SLOP_PX } from '@sousvide/player/ui/swipe-down'

import {
	classifyFocusDrag,
	type FocusDragStart,
	FOCUS_PULL_PX,
	focusDragDirection,
	focusProgress,
} from './watch-focus'

const start: FocusDragStart = {
	region: 'content',
	state: 'off',
	scrollY: 0,
	touches: 1,
	defaultPrevented: false,
	blocked: false,
}

describe('watch-focus', () => {
	it.each(['player', 'exit', 'outside'] as const)('never starts in the %s region', (region) => {
		expect(focusDragDirection({ ...start, region })).toBeNull()
		expect(focusDragDirection({ ...start, region, state: 'on' })).toBeNull()
	})

	it('starts a down pull on content only when off and at the top', () => {
		expect(focusDragDirection(start)).toBe('down')
		expect(focusDragDirection({ ...start, scrollY: -5 })).toBe('down')
		expect(focusDragDirection({ ...start, scrollY: 1 })).toBeNull()
		expect(focusDragDirection({ ...start, state: 'pulling' })).toBeNull()
		expect(focusDragDirection({ ...start, state: 'on' })).toBeNull()
	})

	it('starts an up pull on the backdrop only when on', () => {
		expect(focusDragDirection({ ...start, region: 'backdrop' })).toBeNull()
		expect(focusDragDirection({ ...start, region: 'backdrop', state: 'pulling' })).toBeNull()
		expect(focusDragDirection({ ...start, region: 'backdrop', state: 'on' })).toBe('up')
	})

	it('leaves blocked, claimed and multi-touch starts alone', () => {
		expect(focusDragDirection({ ...start, blocked: true })).toBeNull()
		expect(focusDragDirection({ ...start, defaultPrevented: true })).toBeNull()
		expect(focusDragDirection({ ...start, touches: 2 })).toBeNull()
	})

	it.each([
		['down', 1],
		['up', -1],
	] as const)('classifies a %s pull once the touch moves past the slop', (direction, sign) => {
		expect(classifyFocusDrag(DRAG_SLOP_PX, sign * DRAG_SLOP_PX, direction)).toBe('pending')
		expect(classifyFocusDrag(20, sign * 20, direction)).toBe('pull')
		expect(classifyFocusDrag(-21, sign * 20, direction)).toBe('ignore')
		expect(classifyFocusDrag(0, -sign * 20, direction)).toBe('ignore')
	})

	it.each([
		['down', 1],
		['up', -1],
	] as const)('reaches full progress at the travel threshold for a %s pull', (direction, sign) => {
		expect(focusProgress(-sign * 20, direction)).toBe(0)
		expect(focusProgress(sign * DRAG_SLOP_PX, direction)).toBe(0)
		expect(focusProgress((sign * (DRAG_SLOP_PX + FOCUS_PULL_PX)) / 2, direction)).toBe(0.5)
		expect(focusProgress(sign * (FOCUS_PULL_PX - 1), direction)).toBeLessThan(1)
		expect(focusProgress(sign * FOCUS_PULL_PX, direction)).toBe(1)
		expect(focusProgress(sign * (FOCUS_PULL_PX + 1), direction)).toBe(1)
	})
})
