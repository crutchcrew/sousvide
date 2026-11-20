import { invariant } from '@crutchcrew/invariant'

/** Concurrent videoplayback streams one subject (user, or IP when signed out) may hold open. */
export const MAX_STREAMS = 6

const open = new Map<string, number>()

/**
 * Takes one of `subject`'s stream slots, or returns null when all are in use. Call the returned
 * function to give the slot back; calling it again does nothing.
 */
export function acquireStream(subject: string): (() => void) | null {
	const count = open.get(subject) ?? 0

	if (count >= MAX_STREAMS) {
		return null
	}

	open.set(subject, count + 1)

	let released = false

	return () => {
		if (released) {
			return
		}

		released = true
		const left = (open.get(subject) ?? 1) - 1

		if (left > 0) {
			open.set(subject, left)
		} else {
			open.delete(subject)
		}
	}
}

interface Usage {
	bytes: number
	/** The highest threshold (80 or 100, in percent) already logged today. */
	warned: 0 | 80 | 100
}

const DAY_MS = 86_400_000

let day = Math.floor(Date.now() / DAY_MS)

const usage = new Map<string, Usage>()

/** Today's usage table; a new UTC day starts it empty, which also keeps it from growing forever. */
function today(now: number): Map<string, Usage> {
	const current = Math.floor(now / DAY_MS)

	if (current !== day) {
		day = current
		usage.clear()
	}

	return usage
}

/**
 * Seconds until UTC midnight when `subject` has used up `limit` bytes today, otherwise null. Meant
 * to be checked at request start. Counting happens as bytes flow (`countBytes`), so the streams
 * already in flight can push a subject past the limit; the overshoot is bounded by `MAX_STREAMS`
 * responses.
 */
export function budgetRetryAfter(subject: string, limit: number, now = Date.now()): number | null {
	if ((today(now).get(subject)?.bytes ?? 0) < limit) {
		return null
	}

	return Math.ceil(((day + 1) * DAY_MS - now) / 1000)
}

/** Adds `count` relayed bytes to `subject`'s day, logging once at 80 % and once at 100 % of `limit`. */
// oxlint-disable-next-line eslint/max-params
export function countBytes(subject: string, count: number, limit: number, now = Date.now()): void {
	const table = today(now)
	const entry = table.get(subject) ?? { bytes: 0, warned: 0 }
	entry.bytes += count
	table.set(subject, entry)

	// oxlint-disable-next-line eslint/no-nested-ternary
	const threshold = entry.bytes >= limit ? 100 : entry.bytes >= limit * 0.8 ? 80 : 0

	if (threshold > entry.warned) {
		entry.warned = threshold
		invariant.warn(
			`[proxy] ${subject} reached ${threshold}% of its daily byte budget (${limit} bytes)`,
		)
	}
}
