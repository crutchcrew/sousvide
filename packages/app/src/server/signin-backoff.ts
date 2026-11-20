import { createTrustedPairs, hasRoom } from './capped-map'

/** Failures within this window count towards a username's backoff. */
const WINDOW_MS = 15 * 60_000

/** Failed sign-ins in the window before backoff starts. */
const THRESHOLD = 10

const BASE_DELAY_MS = 30_000

const MAX_DELAY_MS = 15 * 60_000

const MAX_ENTRIES = 50_000

/** What a new pair is told to wait while every slot holds an active entry. */
const FULL_RETRY_AFTER_SEC = 5

/** Failures across all clients within the window before a username is slowed down for strangers. */
const GLOBAL_THRESHOLD = 100

/** While slowed down, a client without a prior success gets one attempt per this long. */
const SLOWDOWN_INTERVAL_MS = 5000

interface Entry {
	failures: number
	inFlight: number
	lastFailureAt: number
	lockedUntil: number
}

/** Failures for one username across every client, to detect a distributed guessing attack. */
interface GlobalEntry {
	failures: number
	windowStartedAt: number
	lastAdmittedAt: number
}

export interface SignInReservation {
	failure: () => void
	success: () => void
	/** Safe to call again after finalization. */
	release: () => void
}

export interface SignInBackoff {
	/** Atomically admits an attempt or returns the retry delay in seconds. */
	reserve: (username: string, client: string) => SignInReservation | number
	/** Seconds until `client` may try `username` again, or null when it isn't locked. */
	retryAfter: (username: string, client: string) => number | null
	recordFailure: (username: string, client: string) => void
	/** Forgets a pair's failures after a successful sign-in and trusts it from now on. */
	reset: (username: string, client: string) => void
	readonly size: number
}

/**
 * Sign-in backoff in two layers, neither revealing whether the account exists. Usernames must be
 * normalized and truncated, and `client` must be `ipKey(...)` (IPv6 already collapsed to /64), by
 * the caller.
 *
 * 1. Per (username, client): after 10 failures within 15 minutes that pair is locked for 30 s,
 *    doubling with each further failure up to 15 min. One IP can't lock the real user out.
 * 2. Per username across all clients: above 100 failures in 15 minutes the username accepts one
 *    attempt per 5 s from any client that hasn't signed in to it before. A client that has (within
 *    30 days) is never slowed. Trusted pairs live in memory only, so a restart forgets them.
 *
 * All maps are capped at `maxEntries`, and an entry that is still counting, locked or in flight is
 * never evicted (a flood of distinct clients, such as the 65k /64s of one IPv6 /48, must not reset
 * anyone's counters). Idle entries are swept first; if every slot is active, a new pair or username
 * is refused with a short retry delay (fail closed) until one goes idle.
 */
// oxlint-disable-next-line eslint/max-lines-per-function
export function createSignInBackoff(
	now: () => number = () => Date.now(),
	maxEntries = MAX_ENTRIES,
): SignInBackoff {
	const entries = new Map<string, Entry>()
	const globals = new Map<string, GlobalEntry>()
	const { isTrusted, trust } = createTrustedPairs(maxEntries)

	// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
	const pairKey = (username: string, client: string) => `${client}|${username}`

	function expired(entry: Entry, time: number): boolean {
		return (
			entry.inFlight === 0 && entry.lockedUntil <= time && time - entry.lastFailureAt >= WINDOW_MS
		)
	}

	/** The entry for `key`, or null when it is new and every slot holds an active entry. */
	function getEntry(key: string, time: number): Entry | null {
		let entry = entries.get(key)

		if (!entry || expired(entry, time)) {
			if (!entry && !hasRoom(entries, maxEntries, (old) => expired(old, time))) {
				return null
			}

			entry = { failures: 0, inFlight: 0, lastFailureAt: time, lockedUntil: 0 }
		}

		entries.set(key, entry)

		return entry
	}

	function liveGlobal(username: string, time: number): GlobalEntry | undefined {
		const entry = globals.get(username)

		if (entry && time - entry.windowStartedAt >= WINDOW_MS) {
			globals.delete(username)

			return undefined
		}

		return entry
	}

	function globalIdle(entry: GlobalEntry, time: number): boolean {
		return time - entry.windowStartedAt >= WINDOW_MS
	}

	function countGlobalFailure(username: string, time: number) {
		let entry = liveGlobal(username, time)

		if (!entry) {
			// Every slot counting: this username goes uncounted, and `reserve` refuses new ones.
			if (!hasRoom(globals, maxEntries, (old) => globalIdle(old, time))) {
				return
			}

			entry = { failures: 0, windowStartedAt: time, lastAdmittedAt: 0 }
			globals.set(username, entry)
		}

		entry.failures += 1
	}

	/** Whether a failure for `username` could be counted: it has an entry or there is room for one. */
	function canCount(username: string, time: number): boolean {
		return (
			liveGlobal(username, time) !== undefined ||
			hasRoom(globals, maxEntries, (old) => globalIdle(old, time))
		)
	}

	/** Seconds to wait under the global slowdown, or null when `key`'s attempt is admitted. */
	function slowdown(username: string, key: string, time: number): number | null {
		const global = liveGlobal(username, time)

		if (!global || global.failures < GLOBAL_THRESHOLD || isTrusted(key, time)) {
			return null
		}

		const wait = global.lastAdmittedAt + SLOWDOWN_INTERVAL_MS - time

		if (wait > 0) {
			return Math.ceil(wait / 1000)
		}

		global.lastAdmittedAt = time

		return null
	}

	const backoff: SignInBackoff = {
		get size() {
			return entries.size
		},
		retryAfter(username, client) {
			const key = pairKey(username, client)
			const entry = entries.get(key)
			const time = now()

			if (!entry) {
				return null
			}

			if (expired(entry, time)) {
				entries.delete(key)

				return null
			}

			if (entry.lockedUntil > time) {
				return Math.ceil((entry.lockedUntil - time) / 1000)
			}

			// After a cooldown, allow one probe even when the failure count exceeds the threshold.
			if (entry.inFlight > 0 && entry.failures + entry.inFlight >= THRESHOLD) {
				return BASE_DELAY_MS / 1000
			}

			return null
		},
		reserve(username, client) {
			const key = pairKey(username, client)
			const retryAfter = backoff.retryAfter(username, client)

			if (retryAfter !== null) {
				return retryAfter
			}

			const slowed = slowdown(username, key, now())

			if (slowed !== null) {
				return slowed
			}

			const time = now()

			if (!canCount(username, time)) {
				return FULL_RETRY_AFTER_SEC
			}

			const found = getEntry(key, time)

			if (!found) {
				return FULL_RETRY_AFTER_SEC
			}

			const entry: Entry = found
			entry.inFlight += 1
			let finished = false

			function finish(): boolean {
				if (finished) {
					return false
				}

				finished = true
				entry.inFlight -= 1

				// A success or LRU eviction may have replaced this reservation's state.
				return entries.get(key) === entry
			}

			return {
				failure() {
					if (finish()) {
						backoff.recordFailure(username, client)
					}
				},
				success() {
					if (finish()) {
						backoff.reset(username, client)
					}
				},
				release() {
					if (finish() && entry.inFlight === 0 && entry.failures === 0) {
						entries.delete(key)
					}
				},
			}
		},
		recordFailure(username, client) {
			const time = now()
			const entry = getEntry(pairKey(username, client), time)

			// A pair that `reserve` admitted already has a slot, so this only happens when it was evicted.
			if (!entry) {
				countGlobalFailure(username, time)

				return
			}

			entry.failures += 1
			entry.lastFailureAt = time

			if (entry.failures >= THRESHOLD) {
				const delay = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (entry.failures - THRESHOLD))
				entry.lockedUntil = time + delay
			}

			countGlobalFailure(username, time)
		},
		reset(username, client) {
			const key = pairKey(username, client)
			entries.delete(key)
			trust(key, now())
		},
	}

	return backoff
}

const backoff = createSignInBackoff()

export const signInRetryAfter = backoff.retryAfter

export const reserveSignInAttempt = backoff.reserve

export const recordSignInFailure = backoff.recordFailure

export const resetSignInFailures = backoff.reset
