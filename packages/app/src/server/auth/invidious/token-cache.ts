export interface CachedApiToken {
	tokenId: string
	userId: string
	scopes: string[]
	/** The earlier of idle and absolute expiry. */
	expiresAt: number
	lastUsedAt: number
	absoluteExpiry: number | null
}

export interface TokenCache {
	get: (hash: string) => CachedApiToken | null
	set: (hash: string, token: CachedApiToken) => void
	deleteToken: (hash: string) => void
	deleteUser: (userId: string) => void
}

export function createTokenCache(now: () => number = () => Date.now()): TokenCache {
	const entries = new Map<string, { token: CachedApiToken; until: number }>()

	return {
		get(hash: string): CachedApiToken | null {
			const entry = entries.get(hash)

			if (!entry) {
				return null
			}

			entries.delete(hash)

			if (entry.until <= now() || entry.token.expiresAt <= now()) {
				return null
			}

			entries.set(hash, entry)

			return entry.token
		},
		set(hash: string, token: CachedApiToken): void {
			entries.delete(hash)
			entries.set(hash, { token, until: now() + 5 * 60_000 })

			if (entries.size > 1000) {
				const oldest = entries.keys().next()

				if (oldest.done !== true) {
					entries.delete(oldest.value)
				}
			}
		},
		deleteToken(hash: string): void {
			entries.delete(hash)
		},
		deleteUser(userId: string): void {
			for (const [hash, entry] of entries) {
				if (entry.token.userId === userId) {
					entries.delete(hash)
				}
			}
		},
	}
}

export const tokenCache = createTokenCache()
