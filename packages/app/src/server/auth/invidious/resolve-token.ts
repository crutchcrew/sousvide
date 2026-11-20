import { eq } from 'drizzle-orm'

import { apiTokensTable } from '../../db/schema/users'
import type { LibraryDb } from '../../db/types'
import type { User } from '../../user'
import { type loadUser } from '../session'
import { type CachedApiToken, type TokenCache } from './token-cache'
import { hashApiToken } from './token-hash'

export const API_TOKEN_IDLE_MS = 180 * 86_400_000

export interface ResolvedApiToken {
	user: User
	apiToken: { id: string; scopes: string[] }
	sessionId: null
}

export interface TokenStore {
	database: LibraryDb
	cache: TokenCache
	now: () => number
	userLoader: typeof loadUser
}

function readToken(hash: string, database: LibraryDb): CachedApiToken | null {
	const row = database.select().from(apiTokensTable).where(eq(apiTokensTable.hash, hash)).get()

	if (row === undefined || row.revokedAt !== null) {
		return null
	}

	return {
		tokenId: row.id,
		userId: row.userId,
		scopes: row.scopes,
		lastUsedAt: row.lastUsedAt.getTime(),
		absoluteExpiry: row.expiresAt?.getTime() ?? null,
		expiresAt: Math.min(
			row.lastUsedAt.getTime() + API_TOKEN_IDLE_MS,
			row.expiresAt?.getTime() ?? Infinity,
		),
	}
}

export function resolveApiToken(
	token: string,
	{ database, cache, now, userLoader }: TokenStore,
): ResolvedApiToken | null {
	if (!/^svt_[A-Za-z0-9_-]{43}$/u.test(token)) {
		return null
	}

	const hash = hashApiToken(token)
	const cached = cache.get(hash)
	const entry = cached ?? readToken(hash, database)

	if (entry === null || entry.expiresAt <= now()) {
		return null
	}

	const user = userLoader(entry.userId)

	if (!user) {
		cache.deleteUser(entry.userId)

		return null
	}

	if (now() - entry.lastUsedAt >= 3_600_000) {
		database
			.update(apiTokensTable)
			.set({ lastUsedAt: new Date(now()) })
			.where(eq(apiTokensTable.id, entry.tokenId))
			.run()
		entry.lastUsedAt = now()
		entry.expiresAt = Math.min(now() + API_TOKEN_IDLE_MS, entry.absoluteExpiry ?? Infinity)
	}

	if (cached === null) {
		cache.set(hash, entry)
	}

	return { user, apiToken: { id: entry.tokenId, scopes: entry.scopes }, sessionId: null }
}
