import { DRAG_SLOP_PX } from '@sousvide/player/ui/swipe-down'

export type WatchFocusState = 'off' | 'pulling' | 'on'

export type FocusRegion = 'content' | 'player' | 'backdrop' | 'exit' | 'outside'

export const FOCUS_PULL_PX = 96

export interface FocusDragStart {
	region: FocusRegion
	state: WatchFocusState
	scrollY: number
	touches: number
	defaultPrevented: boolean
	blocked: boolean
}

/** Which way a touch may pull, or null when it belongs to the page or player. */
export function focusDragDirection(start: FocusDragStart): 'down' | 'up' | null {
	if (start.touches !== 1 || start.defaultPrevented || start.blocked) {
		return null
	}

	if (start.region === 'content' && start.state === 'off' && start.scrollY <= 0) {
		return 'down'
	}

	return start.region === 'backdrop' && start.state === 'on' ? 'up' : null
}

export function classifyFocusDrag(
	dx: number,
	dy: number,
	direction: 'down' | 'up',
): 'pending' | 'pull' | 'ignore' {
	const across = Math.abs(dx)

	if (Math.max(across, Math.abs(dy)) <= DRAG_SLOP_PX) {
		return 'pending'
	}

	const travel = direction === 'down' ? dy : -dy

	return travel > 0 && travel >= across ? 'pull' : 'ignore'
}

/** Progress toward committing the pull, from 0 to 1. */
export function focusProgress(dy: number, direction: 'down' | 'up'): number {
	const travel = direction === 'down' ? dy : -dy
	const progress = (travel - DRAG_SLOP_PX) / (FOCUS_PULL_PX - DRAG_SLOP_PX)

	return Math.min(1, Math.max(0, progress))
}
