/**
 * How long after the last sign of playback someone may still be watching from their buffer. The player
 * buffers at most ten minutes ahead (`MAX_BUFFER_AHEAD_SECS`) and a media request takes at most one
 * minute; the rest is for slowed down playback and clients that buffer more.
 */
const QUIET_MS = 15 * 60_000

/** A restart does not stop playback, so the server's start counts as a sign of it. */
let lastPlayback = Date.now()

/**
 * Called whenever the server fetches media or is about to hand out stream URLs. All media passes through the
 * server, so nobody plays a video without this.
 */
export function notePlayback(): void {
	lastPlayback = Date.now()
}

/** Whether someone on the instance may be watching a video at `now`. */
export function maybeWatching(now: number): boolean {
	return now - lastPlayback < QUIET_MS
}
