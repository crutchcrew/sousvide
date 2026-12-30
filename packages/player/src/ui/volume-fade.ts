/** How long before a stop the volume starts to go down. */
const FADE_MS = 10_000

/**
 * Turns `video` down over the last seconds before a stop. Call the result with the time left, as often
 * as there is news; further away than the fade it puts the viewer's volume back.
 */
export function volumeFade(
	video: Pick<HTMLVideoElement, 'volume' | 'muted' | 'paused'>,
): (remainingMs: number) => void {
	/* `level` is the viewer's volume, `fromMs` the time left at which it was full, `set` what the last
	   step made of it. */
	let fade: { level: number; fromMs: number; set: number } | null = null

	return (remainingMs) => {
		if (remainingMs > FADE_MS) {
			// A volume other than the last step's is one the viewer chose meanwhile.
			if (fade !== null && video.volume === fade.set) {
				video.volume = fade.level
			}

			fade = null

			return
		}

		// Muted, by the viewer or for a SponsorBlock segment, there is nothing to fade.
		if (video.paused || video.muted) {
			return
		}

		fade ??= { level: video.volume, fromMs: FADE_MS, set: video.volume }

		if (video.volume !== fade.set) {
			/* Back at the viewer's volume by itself: iOS, where it is read-only and a write lasts a tick at
			   most. Any other volume is a new choice, which fades over the time left. */
			fade =
				video.volume === fade.level
					? { ...fade, fromMs: 0, set: fade.level }
					: { level: video.volume, fromMs: remainingMs, set: video.volume }
		}

		if (fade.fromMs > 0) {
			video.volume = fade.level * Math.min(1, remainingMs / fade.fromMs)
			fade.set = video.volume
		}
	}
}
