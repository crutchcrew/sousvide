// Autoplay belongs to the queue, so it stays in the app while the player package keeps the rest of the device's memory.
const AUTOPLAY_KEY = 'youtube_player_autoplay'

/*
 * Dispatched on `window` after the viewer flips autoplay, as a plain `Event`: readers call
 * `readAutoplay()` for the value, so the event and storage can't disagree.
 */
export const AUTOPLAY_CHANGED = 'autoplay:changed'

/** Whether autoplay of the next queued video is on (off by default). */
export function readAutoplay(): boolean {
	try {
		return localStorage.getItem(AUTOPLAY_KEY) === 'on'
	} catch {
		return false
	}
}

export function writeAutoplay(on: boolean): void {
	try {
		localStorage.setItem(AUTOPLAY_KEY, on ? 'on' : 'off')
	} catch {
		// Storage is only a convenience.
	}

	globalThis.dispatchEvent(new Event(AUTOPLAY_CHANGED))
}
