/** A video counts as watched, and leaves the home feed, once this share of its duration has been played. */
export const WATCHED_RATIO = 0.8

/** Playback doesn't resume within the last share of a video: the viewer has all but finished it. */
const RESUME_CUTOFF_RATIO = 0.95

/**
 * Whether a history entry means "watched". A null progress is a legacy row from before positions
 * were saved, and an unknown or zero duration can't be compared; both count as watched.
 */
export function isWatched(progress: number | null, duration: number | null): boolean {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	return progress === null || !duration || progress >= duration * WATCHED_RATIO
}

/** Whether `progress` is too close to the end of a video of `duration` seconds to resume from. */
export function isNearEnd(progress: number, duration: number): boolean {
	return progress >= duration * RESUME_CUTOFF_RATIO
}
