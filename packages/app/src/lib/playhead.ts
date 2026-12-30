/** Where the page's player is. */
export interface Playhead {
	videoId: string
	seconds: number
	paused: boolean
	/** The speed it plays at when it isn't paused. */
	rate: number
}

type Listener = (playhead: Playhead) => void

/*
 * The player and what follows it, such as the chat replay, are separate features that may not import
 * each other, so they meet here. Browser state only. The last playhead is kept for a follower that
 * hydrates while the video is paused, when the player has nothing new to say.
 */
let current: Playhead | null = null

const listeners = new Set<Listener>()

/** Called by the player whenever its time or its paused state changes, and with null when it goes. */
export function reportPlayhead(playhead: Playhead | null): void {
	current = playhead

	if (playhead !== null) {
		for (const listener of listeners) {
			listener(playhead)
		}
	}
}

/** Calls `listener` with the playhead, now if a player has reported one, and on every change. Returns the remover. */
export function followPlayhead(listener: Listener): () => void {
	listeners.add(listener)

	if (current !== null) {
		listener(current)
	}

	return () => {
		listeners.delete(listener)
	}
}
