/** Seconds buffered before a VOD starts, or plays after a seek: Shaka plays on the first append. */
export const FAST_GOAL_SECS = 0.01

/**
 * Seconds buffered before a VOD resumes after a stall. On a connection slower than the playing
 * variant, resuming on the next append stalls again a moment later; YouTube's server asks for 6 s
 * (`PLAYBACK_START_POLICY`, 2026-11-16). A direct VOD appends ~5 s segments, so 4-5 s changed
 * nothing measurable and 6 s halved the stalls.
 */
export const PATIENT_GOAL_SECS = 6

/**
 * A load's live goal, or null for a VOD. Live DASH waits for a segment (at least 4 s): resuming on
 * any append at the edge stalls every segment. An HLS playlist is left to Shaka's resume.
 */
export function liveRebufferingGoal({
	live,
	dash,
	segmentSecs,
}: {
	live: boolean
	dash: boolean
	segmentSecs: number
}): number | null {
	if (!live) {
		return null
	}

	return dash ? Math.max(segmentSecs, 4) : FAST_GOAL_SECS
}

/** What decides how much a stall waits for. */
export interface RebufferingState {
	/** The live load's own goal, or null for a VOD. */
	liveGoal: number | null
	/**
	 * This video has played. A reload of the same video (after an error, a protocol switch, a SABR
	 * recovery, the return from AirPlay) counts as started; its first frame is still fast, because
	 * the load sets the fast goal and buffering during a load changes nothing.
	 */
	started: boolean
	/** The media element is seeking: the buffering is the viewer's seek, not a stall. */
	seeking: boolean
	/**
	 * The browser refused media in this load (a quota error). Shaka then buffers less after each one
	 * (`bufferingScale`), down to a few seconds, so a patient goal might never be reached.
	 */
	bufferLimited: boolean
}

/**
 * Shaka's `rebufferingGoal` for a buffering state that is starting now. Shaka reports a seek into
 * unbuffered media and a stall the same way (its buffer lead fell below the threshold), so the
 * element's `seeking` tells them apart.
 */
export function rebufferingGoal({
	liveGoal,
	started,
	seeking,
	bufferLimited,
}: RebufferingState): number {
	if (liveGoal !== null) {
		return liveGoal
	}

	return started && !seeking && !bufferLimited ? PATIENT_GOAL_SECS : FAST_GOAL_SECS
}
