/*
 * A private session belongs to one tab. Its flag lives in sessionStorage, which survives navigation
 * and reloads and is not shared with other tabs. The server never learns of it as account state:
 * what records on its own asks here first, and sends nothing.
 */
const KEY = 'sousvide_private'

/** Fired on `window` when the session starts or ends. */
const CHANGED = 'sousvide:private-session'

/** `unknown` when the browser refuses the tab its storage: it may be private, so nothing is recorded. */
type SessionState = 'on' | 'off' | 'unknown'

/* Kept in memory once read: if site data is cleared while the indicator is up, the page stays private. */
let state: SessionState | null = null

/* The video whose player keeps it unrecorded, until that player goes away. */
let unrecorded: string | null = null

function stored(): SessionState {
	try {
		return sessionStorage.getItem(KEY) === 'on' ? 'on' : 'off'
	} catch {
		return 'unknown'
	}
}

function current(): SessionState {
	state ??= stored()

	return state
}

/** Whether to record nothing: this tab is in a private session, or may be in one. */
export function isPrivateSession(): boolean {
	return current() !== 'off'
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

	state = on ? 'on' : 'off'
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

/**
 * Calls `handler` now and on every change, with whether to record nothing and whether that is only
 * because the browser won't say if the tab is private. Returns the remover.
 */
export function onPrivateSession(handler: (active: boolean, unknown: boolean) => void): () => void {
	function notify() {
		handler(isPrivateSession(), current() === 'unknown')
	}

	/*
	 * A page the browser kept in its back/forward cache missed what the tab did since. What it knew
	 * before says nothing of that, so a refused read makes it unknown.
	 */
	function restore(event: PageTransitionEvent) {
		if (event.persisted) {
			state = stored()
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
