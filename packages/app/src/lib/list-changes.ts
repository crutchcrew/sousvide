/*
 * What a page tells whoever keeps a copy of a list the visitor can go back to
 * (`components/kept-lists.ts`): the copy would show the list as it was.
 */

/** Sent on `document` when rows were added to a playlist, removed from it or moved in it. */
export const PLAYLIST_CHANGED = 'sousvide:playlist-changed'

/** Sent on `document` when the viewer subscribed to a channel or unsubscribed from it. */
export const SUBSCRIPTION_CHANGED = 'sousvide:subscription-changed'

export interface SubscriptionChange {
	channelId: string
	subscribed: boolean
}

declare global {
	interface DocumentEventMap {
		[PLAYLIST_CHANGED]: CustomEvent<string>
		[SUBSCRIPTION_CHANGED]: CustomEvent<SubscriptionChange>
	}
}

function announce(event: Event): void {
	// Specs call the requests that announce without a page.
	if ('document' in globalThis) {
		document.dispatchEvent(event)
	}
}

/** `playlistId` can be the bare prefix of the viewer's own system playlist (`WL`, `LL`, `HL`). */
export function announcePlaylistChange(playlistId: string): void {
	announce(new CustomEvent(PLAYLIST_CHANGED, { detail: playlistId }))
}

export function announceSubscription(change: SubscriptionChange): void {
	announce(new CustomEvent(SUBSCRIPTION_CHANGED, { detail: change }))
}
