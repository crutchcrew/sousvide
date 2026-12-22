/** A touch must move past this many pixels before it is a pull, a scroll or a sideways drag. */
export const PULL_SLOP_PX = 10

/** How far the indicator travels per pixel of finger travel past the slop: the page resists the pull. */
export const PULL_RESISTANCE = 0.6

/** Released with the indicator at least this far down, the page refreshes. */
export const REFRESH_AT_PX = 56

/** The indicator never follows the finger further than this. */
export const MAX_PULL_PX = 88

/** What a touch that moved by `dx` and `dy` pixels is doing: not decided yet, a pull down, or something else. */
export function classifyPull(dx: number, dy: number): 'pending' | 'pull' | 'ignore' {
	if (Math.max(Math.abs(dx), Math.abs(dy)) <= PULL_SLOP_PX) {
		return 'pending'
	}

	// A drag up scrolls the page and a mostly sideways one belongs to what is under the finger.
	return dy > 0 && dy >= Math.abs(dx) ? 'pull' : 'ignore'
}

/** How far down the indicator sits when the finger has moved `dy` pixels down. */
export function pullOffset(dy: number): number {
	return Math.min(MAX_PULL_PX, Math.max(0, dy - PULL_SLOP_PX) * PULL_RESISTANCE)
}

/** Whether releasing with the indicator at `offset` refreshes the page. */
export function reachesRefresh(offset: number): boolean {
	return offset >= REFRESH_AT_PX
}

/** The watch page, with or without a trailing slash, leaves the gesture to the player, where the same swipe hides the interface. */
export function refreshesOn(pathname: string): boolean {
	return !/^\/watch\/?$/u.test(pathname)
}
