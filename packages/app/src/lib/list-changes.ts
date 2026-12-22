/** Sent on `document` when rows were removed from a list or moved in it. */
export const LIST_CHANGED = 'sousvide:list-changed'

/** Tells whoever keeps a copy of a list (`components/kept-lists.ts`) that it is out of date. */
export function announceListChange(): void {
	// Specs call the requests that announce without a page.
	if ('document' in globalThis) {
		document.dispatchEvent(new Event(LIST_CHANGED))
	}
}
