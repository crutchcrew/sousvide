import { and, eq, isNull, lt, or } from 'drizzle-orm'

import { db } from '../../db'
import { apiTokensTable } from '../../db/schema/users'
import type { LibraryDb } from '../../db/types'
import { loadUser } from '../session'
import { API_TOKEN_IDLE_MS, resolveApiToken, type ResolvedApiToken } from './resolve-token'
import { tokenCache, type TokenCache } from './token-cache'
import { hashApiToken } from './token-hash'

export { API_TOKEN_IDLE_MS } from './resolve-token'

export { hashApiToken } from './token-hash'

type TokenSummary = Pick<
	typeof apiTokensTable.$inferSelect,
	'id' | 'label' | 'scopes' | 'createdAt' | 'lastUsedAt' | 'expiresAt'
>

interface ApiTokens {
	issue: (
		userId: string,
		scopes: string[],
		options: { label: string; expiresAt?: Date | null },
	) => { id: string; token: string }
	resolve: (token: string) => ResolvedApiToken | null
	revoke: (userId: string, id: string) => boolean
	revokeAll: (userId: string) => void
	list: (userId: string) => TokenSummary[]
}

interface Options {
	database?: LibraryDb
	cache?: TokenCache
	now?: () => number
	userLoader?: typeof loadUser
}

export function createApiTokens({
	database = db,
	cache = tokenCache,
	now = () => Date.now(),
	userLoader = loadUser,
}: Options = {}): ApiTokens {
	return {
		issue(userId, scopes, { label, expiresAt = null }) {
			const token = `svt_${crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: 'base64url', omitPadding: true })}`

			const row = database
				.insert(apiTokensTable)
				.values({
					userId,
					scopes,
					label,
					hash: hashApiToken(token),
					expiresAt,
					createdAt: new Date(now()),
					lastUsedAt: new Date(now()),
				})
				.returning({ id: apiTokensTable.id })
				.get()

			return { id: row.id, token }
		},
		resolve(token) {
			return resolveApiToken(token, { database, cache, now, userLoader })
		},
		revoke(userId, id) {
			const rows = database
				.update(apiTokensTable)
				.set({ revokedAt: new Date(now()) })
				.where(
					and(
						eq(apiTokensTable.id, id),
						eq(apiTokensTable.userId, userId),
						isNull(apiTokensTable.revokedAt),
					),
				)
				.returning({ hash: apiTokensTable.hash })
				.all()

			const row = rows.at(0)

			if (!row) {
				return false
			}

			cache.deleteToken(row.hash)

			return true
		},
		revokeAll(userId) {
			database
				.update(apiTokensTable)
				.set({ revokedAt: new Date(now()) })
				.where(and(eq(apiTokensTable.userId, userId), isNull(apiTokensTable.revokedAt)))
				.run()
			cache.deleteUser(userId)
		},
		list(userId) {
			return database
				.select({
					id: apiTokensTable.id,
					label: apiTokensTable.label,
					scopes: apiTokensTable.scopes,
					createdAt: apiTokensTable.createdAt,
					lastUsedAt: apiTokensTable.lastUsedAt,
					expiresAt: apiTokensTable.expiresAt,
				})
				.from(apiTokensTable)
				.where(and(eq(apiTokensTable.userId, userId), isNull(apiTokensTable.revokedAt)))
				.all()
		},
	}
}

export function sweepApiTokens(database: LibraryDb = db, now = Date.now()): number {
	const idle = new Date(now - API_TOKEN_IDLE_MS)
	const absolute = new Date(now)
	const revoked = new Date(now - 86_400_000)

	return database
		.delete(apiTokensTable)
		.where(
			or(
				lt(apiTokensTable.lastUsedAt, idle),
				lt(apiTokensTable.expiresAt, absolute),
				lt(apiTokensTable.revokedAt, revoked),
			),
		)
		.run().changes
}

export const apiTokens = createApiTokens()
