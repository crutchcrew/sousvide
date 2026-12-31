/** Playback doesn't resume within the last share of a video: the viewer has all but finished it. */
const CUTOFF_RATIO = 0.95

/**
 * Nor within its last seconds, which are more than that share of a short video. A video watched to its
 * end can be saved up to two seconds before it: YouTube gives a length in whole seconds, and a position
 * within a second of the last one saved is not saved again.
 */
const CUTOFF_SECS = 2

/**
 * Where a video resumes, in seconds, for a viewer who left it at `position`. Null when it starts over:
 * they had all but finished it or never started, or its length is unknown.
 */
export function resumeAt(position: number | null, duration: number | null): number | null {
	if (position === null || duration === null || position <= 0) {
		return null
	}

	return position < Math.min(duration * CUTOFF_RATIO, duration - CUTOFF_SECS) ? position : null
}
