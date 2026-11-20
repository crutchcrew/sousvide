/**
 * Whether `map` has room for a new key under `maxEntries`. A full map drops its idle entries
 * first; entries that are still active are never evicted, so a flood of new keys can't reset them.
 */
export function hasRoom<V>(
	map: Map<string, V>,
	maxEntries: number,
	idle: (value: V) => boolean,
): boolean {
	if (map.size < maxEntries) {
		return true
	}

	for (const [key, value] of map) {
		if (idle(value)) {
			map.delete(key)
		}
	}

	return map.size < maxEntries
}

/** How long a successful (username, client) pair stays trusted. */
const TRUSTED_TTL_MS = 30 * 24 * 60 * 60_000

export interface TrustedPairs {
	isTrusted: (key: string, time: number) => boolean
	trust: (key: string, time: number) => void
}

/** Pairs that signed in successfully, with expiry. In memory only, capped like the other maps. */
export function createTrustedPairs(maxEntries: number): TrustedPairs {
	/** Pair key to expiry time. */
	const trusted = new Map<string, number>()

	return {
		isTrusted(key, time) {
			const until = trusted.get(key)

			if (until === undefined) {
				return false
			}

			if (until <= time) {
				trusted.delete(key)

				return false
			}

			return true
		},
		trust(key, time) {
			trusted.delete(key)

			// A full map of live trust just leaves this pair untrusted, which only slows it down.
			if (hasRoom(trusted, maxEntries, (until) => until <= time)) {
				trusted.set(key, time + TRUSTED_TTL_MS)
			}
		},
	}
}
