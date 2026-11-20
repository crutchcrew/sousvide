import { password } from 'bun'

import { and, eq, isNull } from 'drizzle-orm'

import { db } from '../db'
import { apiTokensTable, usersTable } from '../db/schema/users'
import type { LibraryDb } from '../db/types'
import { tokenService } from './token-service'

interface Options {
	database?: LibraryDb
	sessions?: Pick<typeof tokenService, 'revokeAllSessions'>
}

/**
 * The reset behind `sousvide-admin reset-password`: sets a random temporary password and revokes
 * what the old one had granted, the user's sessions and Invidious API tokens, in the database.
 * Returns the temporary password.
 *
 * It runs in the CLI's process, so it can't reach a running server's memory: that server accepts
 * an access token it already issued until the token expires, and an API token or Basic password
 * it cached until the cache entry does.
 */
export async function resetPassword(
	userId: string,
	{ database = db, sessions = tokenService }: Options = {},
): Promise<string> {
	const temporaryPassword = crypto.getRandomValues(new Uint8Array(12)).toBase64({
		alphabet: 'base64url',
		omitPadding: true,
	})

	const passwordHash = await password.hash(temporaryPassword)
	database.update(usersTable).set({ passwordHash }).where(eq(usersTable.id, userId)).run()
	sessions.revokeAllSessions(userId)

	/*
	 * The statement of `apiTokens.revokeAll`, whose module the CLI bundle can't load (its imports
	 * reach a Vite `?raw` import); the token cache it also clears is the running server's.
	 */
	database
		.update(apiTokensTable)
		.set({ revokedAt: new Date() })
		.where(and(eq(apiTokensTable.userId, userId), isNull(apiTokensTable.revokedAt)))
		.run()

	return temporaryPassword
}
