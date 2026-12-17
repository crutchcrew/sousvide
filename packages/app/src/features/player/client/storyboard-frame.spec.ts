import { describe, expect, it } from 'bun:test'

import type { PlayerStoryboard } from '@sousvide/player/storyboard'

import { storyboardFrame } from './storyboard-frame'

// 60 frames, 10 seconds apart, 5 across and 4 down: sheets of 20, so three of them.
const storyboard: PlayerStoryboard = {
	width: 160,
	height: 90,
	columns: 5,
	rows: 4,
	count: 60,
	interval: 10_000,
	sheets: 3,
}

describe('storyboardFrame', () => {
	it('maps a time to its sheet and tile', () => {
		expect(storyboardFrame(0, storyboard)).toEqual({ sheet: 0, x: 0, y: 0 })
		expect(storyboardFrame(9.9, storyboard)).toEqual({ sheet: 0, x: 0, y: 0 })
		expect(storyboardFrame(70, storyboard)).toEqual({ sheet: 0, x: 2, y: 1 })
		expect(storyboardFrame(200, storyboard)).toEqual({ sheet: 1, x: 0, y: 0 })
		expect(storyboardFrame(415, storyboard)).toEqual({ sheet: 2, x: 1, y: 0 })
	})

	it('clamps the last frame', () => {
		expect(storyboardFrame(590, storyboard)).toEqual({ sheet: 2, x: 4, y: 3 })
		expect(storyboardFrame(10_000, storyboard)).toEqual({ sheet: 2, x: 4, y: 3 })
	})

	it('clamps a time before the start to the first frame', () => {
		expect(storyboardFrame(-5, storyboard)).toEqual({ sheet: 0, x: 0, y: 0 })
	})
})
