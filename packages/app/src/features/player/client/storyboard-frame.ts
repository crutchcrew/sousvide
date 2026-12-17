import type { PlayerStoryboard } from '@sousvide/player/storyboard'

/** Where a frame sits: its sheet and the tile's offset inside it, in frames. */
export interface StoryboardFrame {
	sheet: number
	x: number
	y: number
}

/** The frame showing `time` seconds in: the last one past the end, the first before the start. */
export function storyboardFrame(time: number, storyboard: PlayerStoryboard): StoryboardFrame {
	const { columns, rows, count, interval } = storyboard

	const index = Math.min(Math.max(Math.floor((time * 1000) / interval), 0), count - 1)
	const perSheet = columns * rows

	return {
		sheet: Math.floor(index / perSheet),
		x: index % columns,
		y: Math.floor(index / columns) % rows,
	}
}
