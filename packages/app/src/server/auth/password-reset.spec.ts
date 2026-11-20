import { password } from 'bun'
import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { apiTokenRowFactory } from '#tests/factories/api-token'
import { sessionFactory } from '#tests/factories/session'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { apiTokensTable, sessionsTable, usersTable } from '../db/schema/users'
import { resetPassword } from './password-reset'
import { createTokenService } from './tokens'

const { db } = createTestDb()

/** Whether each session or API token row of the user is revoked. */
function revoked(table: typeof sessionsTable | typeof apiTokensTable, userId: string): boolean[] {
	return db
		.select({ revokedAt: table.revokedAt })
		.from(table)
		.where(eq(table.userId, userId))
		.all()
		.map((row) => row.revokedAt !== null)
}

describe('resetPassword', () => {
	it('sets the temporary password and revokes the sessions and API tokens of that user only', async () => {
		const aliceRow = await userRowFactory.transient({ db }).create()
		const bobRow = await userRowFactory.transient({ db }).create()

		await sessionFactory.transient({ db }).create({ userId: aliceRow.id })
		await sessionFactory.transient({ db }).create({ userId: bobRow.id })
		await apiTokenRowFactory.transient({ db }).create({ userId: aliceRow.id })
		await apiTokenRowFactory.transient({ db }).create({ userId: bobRow.id })

		const temporaryPassword = await resetPassword(aliceRow.id, {
			database: db,
			sessions: createTokenService({ db, secrets: ['password-reset-spec-secret-0123456789'] }),
		})

		const { passwordHash } = db
			.select({ passwordHash: usersTable.passwordHash })
			.from(usersTable)
			.where(eq(usersTable.id, aliceRow.id))
			.get() ?? { passwordHash: '' }

		expect({
			verifies: await password.verify(temporaryPassword, passwordHash),
			alice: [revoked(sessionsTable, aliceRow.id), revoked(apiTokensTable, aliceRow.id)],
			bob: [revoked(sessionsTable, bobRow.id), revoked(apiTokensTable, bobRow.id)],
		}).toEqual({ verifies: true, alice: [[true], [true]], bob: [[false], [false]] })
	})
})
