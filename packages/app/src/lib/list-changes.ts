/*
 * What a page tells whoever keeps a copy of a list the visitor can go back to
 * (`components/kept-lists.ts`): the copy would show the list as it was.
 */

/** Sent on `document` when rows were added to a playlist, removed from it or moved in it. */
export const PLAYLIST_CHANGED = 'sousvide:playlist-changed'

/** Sent on `document` when the viewer subscribed to a channel or unsubscribed from it. */
export const SUBSCRIPTION_CHANGED = 'sousvide:subscription-changed'

/** Sent on `document` when the viewer turned DeArrow titles on or off, which any list may show. */
export const TITLES_CHANGED = 'sousvide:titles-changed'

export interface PlaylistChange {
	/** Can be the bare prefix of the viewer's own system playlist (`WL`, `LL`, `HL`). */
	playlistId: string
	/** The one video that changed, where the page names it. */
	videoId?: string | undefined
}

export interface SubscriptionChange {
	channelId: string
	subscribed: boolean
}

declare global {
	interface DocumentEventMap {
		[PLAYLIST_CHANGED]: CustomEvent<PlaylistChange>
		[SUBSCRIPTION_CHANGED]: CustomEvent<SubscriptionChange>
		[TITLES_CHANGED]: CustomEvent
	}
}

function announce(event: Event): void {
	// Specs call the requests that announce without a page.
	if ('document' in globalThis) {
		document.dispatchEvent(event)
	}
}

export function announcePlaylistChange(playlistId: string, videoId?: string): void {
	announce(new CustomEvent(PLAYLIST_CHANGED, { detail: { playlistId, videoId } }))
}

/** Calls `handler` with every playlist change, for as long as the page is open. The same one is added once. */
export function onPlaylistChange(handler: (event: CustomEvent<PlaylistChange>) => void): void {
	// Specs save positions without a page.
	if ('document' in globalThis) {
		document.addEventListener(PLAYLIST_CHANGED, handler)
	}
}

export function announceSubscription(change: SubscriptionChange): void {
	announce(new CustomEvent(SUBSCRIPTION_CHANGED, { detail: change }))
}

export function announceTitlesChange(): void {
	announce(new CustomEvent(TITLES_CHANGED))
}
