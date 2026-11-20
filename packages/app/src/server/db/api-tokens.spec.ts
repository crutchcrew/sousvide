import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { apiTokenRowFactory } from '#tests/factories/api-token'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { apiTokensTable, usersTable } from './schema/users'

const { db } = createTestDb()

describe('api-tokens', () => {
	it('API tokens persist scopes and cascade with their owner', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const token = await apiTokenRowFactory.transient({ db }).create({ userId: user.id })
		expect(db.select().from(apiTokensTable).where(eq(apiTokensTable.id, token.id)).get()).toEqual(
			token,
		)
		db.delete(usersTable).where(eq(usersTable.id, user.id)).run()
		expect(db.select().from(apiTokensTable).all()).toEqual([])
	})
})
