export type SkipSide = 'back' | 'forward'

/** A run of skips towards one side (arrow keys, media keys, taps), as the skip overlay shows it. */
export interface SkipRun {
	side: SkipSide
	/** Seconds the playhead actually moved in this run; clamping at the start or end adds nothing. */
	seconds: number
	/** Counts the seeks that moved the playhead, so each one replays the overlay's animation. */
	steps: number
	/** False once the run has gone idle: the overlay fades out and the next seek starts over. */
	active: boolean
}

/** Movement below this (seconds) is a seek that hit the start or end and went nowhere. */
export const MIN_SKIP_MOVE = 0.05

/*
 * The run after a seek towards `side` that moved the playhead `moved` seconds (absolute). A seek that
 * moved nothing returns `previous` itself (null when there is none): the caller can tell by identity
 * that there is nothing new to show, and a press at a limit never starts a run or grows one.
 */
export function nextSkipRun(
	previous: SkipRun | null,
	side: SkipSide,
	moved: number,
): SkipRun | null {
	if (moved < MIN_SKIP_MOVE) {
		return previous
	}

	// A change of direction or an idle run starts over.
	const continued = previous?.active === true && previous.side === side ? previous : null

	return {
		side,
		seconds: (continued?.seconds ?? 0) + moved,
		steps: (previous?.steps ?? 0) + 1,
		active: true,
	}
}

/** Seconds the overlay shows: the rounded total, never 0. */
export function shownSkipSeconds(run: SkipRun): number {
	return Math.max(1, Math.round(run.seconds))
}
