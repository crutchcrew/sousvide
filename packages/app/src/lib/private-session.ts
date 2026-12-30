/*
 * A private session belongs to one tab. Its flag lives in sessionStorage, which survives navigation
 * and reloads and is not shared with other tabs. The server never learns of it as account state:
 * what records on its own asks here first, and sends nothing.
 */
const KEY = 'sousvide_private'

/** Fired on `window` when the session starts or ends. */
const CHANGED = 'sousvide:private-session'

/* Kept in memory once read: if site data is cleared while the indicator is up, the page stays private. */
let active: boolean | null = null

/* The video whose player keeps it unrecorded, until that player goes away. */
let unrecorded: string | null = null

/** Null when the browser refuses the read, which says nothing about the session. */
function stored(): boolean | null {
	try {
		return sessionStorage.getItem(KEY) === 'on'
	} catch {
		return null
	}
}

/** Whether this tab is in a private session. */
export function isPrivateSession(): boolean {
	active ??= stored() ?? false

	return active
}

function change(on: boolean): boolean {
	try {
		if (on) {
			sessionStorage.setItem(KEY, 'on')
		} else {
			sessionStorage.removeItem(KEY)
		}
	} catch {
		return false
	}

	active = on
	globalThis.dispatchEvent(new Event(CHANGED))

	return true
}

/** False when the browser refuses the tab its storage: the session would not survive a reload, so it doesn't start. */
export function startPrivateSession(): boolean {
	return change(true)
}

/** False when the browser refuses the change: the session goes on. */
export function endPrivateSession(): boolean {
	return change(false)
}

/** The player says it keeps `videoId` unrecorded, also after the session ends. Returns the remover. */
export function markUnrecorded(videoId: string): () => void {
	unrecorded = videoId

	return () => {
		if (unrecorded === videoId) {
			unrecorded = null
		}
	}
}

/** Whether a player on the page keeps `videoId` unrecorded. False until that player is there. */
export function isUnrecorded(videoId: string): boolean {
	return unrecorded === videoId
}

/** Calls `handler` with the state now and on every change. Returns the remover. */
export function onPrivateSession(handler: (active: boolean) => void): () => void {
	function notify() {
		handler(isPrivateSession())
	}

	/*
	 * A page the browser kept in its back/forward cache missed what the tab did since. When the browser
	 * refuses the read, the page keeps the state it had, so a private one stays private.
	 */
	function restore(event: PageTransitionEvent) {
		if (event.persisted) {
			active = stored() ?? active
			notify()
		}
	}

	globalThis.addEventListener(CHANGED, notify)
	globalThis.addEventListener('pageshow', restore)
	notify()

	return () => {
		globalThis.removeEventListener(CHANGED, notify)
		globalThis.removeEventListener('pageshow', restore)
	}
}
