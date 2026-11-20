export interface HistoryGate {
	/** Marks `userId` as importing; null while one of their imports is already running. */
	claimUser: (userId: string) => (() => void) | null
	/** Takes one of the processing slots; null while all are taken. */
	claimSlot: () => (() => void) | null
}

/**
 * Limits history imports: one per user, and `maxConcurrent` processing at once across the
 * instance. A history import holds the whole parsed file in memory, so these bound the memory a
 * handful of users can pin. Per process, like the other limits.
 */
export function createHistoryGate(maxConcurrent: number): HistoryGate {
	const users = new Set<string>()
	let running = 0

	return {
		claimUser(userId) {
			if (users.has(userId)) {
				return null
			}

			users.add(userId)

			return () => {
				users.delete(userId)
			}
		},
		claimSlot() {
			if (running >= maxConcurrent) {
				return null
			}

			running += 1
			let released = false

			return () => {
				if (!released) {
					released = true
					running -= 1
				}
			}
		},
	}
}
