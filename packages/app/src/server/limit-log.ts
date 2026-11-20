import { invariant } from '@crutchcrew/invariant'

const lastLogged = new Map<string, number>()

let sweptAt = 0

/** Keep repeated segment refusals quiet; expire entries after their ten-second window. */
export function logLimit(bucket: string, subject: string, retryAfter: number): void {
	const now = Date.now()
	const key = `${bucket}:${subject}`
	const last = lastLogged.get(key)

	if (last !== undefined && now - last < 10_000) {
		return
	}

	if (now - sweptAt >= 10_000) {
		sweptAt = now

		for (const [entry, time] of lastLogged) {
			if (now - time >= 10_000) {
				lastLogged.delete(entry)
			}
		}
	}

	lastLogged.set(key, now)
	const loggedSubject = subject.startsWith('user:') ? subject : 'anonymous'

	invariant.log(`[limit] 429 bucket=${bucket} subject=${loggedSubject} retryAfter=${retryAfter}`)
}
