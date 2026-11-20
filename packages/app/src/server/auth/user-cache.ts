import type { User } from '../user'

const TTL_MS = 5 * 60_000

const MAX_ENTRIES = 1000

/** Resolved users by id. Swappable for a shared store if the app ever runs more than one process. */
export interface UserCache {
	get: (userId: string) => User | null
	set: (userId: string, user: User) => void
	/** Call whenever the user's row changes or the user is deleted. */
	delete: (userId: string) => void
}

export function createUserCache(now: () => number = () => Date.now()): UserCache {
	// Map iteration follows insertion order, so the first key is the least recently used.
	const entries = new Map<string, { user: User; until: number }>()

	return {
		get(userId) {
			const entry = entries.get(userId)

			if (!entry) {
				return null
			}

			entries.delete(userId)

			if (entry.until <= now()) {
				return null
			}

			entries.set(userId, entry)

			return entry.user
		},
		set(userId, user) {
			entries.delete(userId)
			entries.set(userId, { user, until: now() + TTL_MS })

			if (entries.size > MAX_ENTRIES) {
				const oldest = entries.keys().next()

				if (oldest.done !== true) {
					entries.delete(oldest.value)
				}
			}
		},
		delete(userId) {
			entries.delete(userId)
		},
	}
}

export const userCache = createUserCache()
