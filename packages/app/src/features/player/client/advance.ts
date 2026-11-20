/*
 * The video a queue or autoplay advance is navigating to, so its player can tell a start nobody chose
 * from one the viewer made (quality-caps.ts). Module state outlives a ClientRouter navigation; a reload
 * drops it, and the next player takes it whichever video it plays. The mark also expires: a navigation
 * that lands on a page without a player leaves it untaken, and a video the viewer starts later must not
 * inherit it. Expiry rather than clearing on `astro:after-swap`: the player isn't persisted, so the
 * advance's own player mounts after the swap and would find the mark already gone.
 */

/** An advance's player takes the mark well within this; a later start is the viewer's. */
export const ADVANCE_EXPIRES_MS = 10_000

let advance: { videoId: string; at: number } | null = null

export function markAdvance(videoId: string): void {
	advance = { videoId, at: Date.now() }
}

/** Whether `videoId` starts from an advance marked under `ADVANCE_EXPIRES_MS` ago; clears the mark. */
export function takeAdvance(videoId: string): boolean {
	const advanced = advance?.videoId === videoId && Date.now() - advance.at < ADVANCE_EXPIRES_MS

	advance = null

	return advanced
}
