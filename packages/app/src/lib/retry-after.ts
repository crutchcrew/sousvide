/**
 * `Retry-After` is whole seconds or an HTTP date. The wait is rounded up and never under a second,
 * so a countdown always has something to show; null when the header is missing or unreadable, and
 * the caller then lets the user retry at once.
 */
export function parseRetryAfter(header: string | null, now: number): number | null {
	if (header === null) {
		return null
	}

	const value = header.trim()
	const seconds = /^\d+$/u.test(value) ? Number(value) : (Date.parse(value) - now) / 1000

	return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : null
}
