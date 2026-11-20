import { describe, expect, it } from 'bun:test'

import { apiTokenRowFactory } from '#tests/factories/api-token'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { apiTokensTable } from '../../db/schema/users'
import { API_TOKEN_IDLE_MS, sweepApiTokens } from './api-tokens'

const { db } = createTestDb()

describe('sweep', () => {
	it('sweep removes idle, absolutely expired and day-old revoked tokens while retaining recent revocations', async () => {
		const owner = await userRowFactory.transient({ db }).create()
		const now = Date.now()
		const factory = apiTokenRowFactory.transient({ db }).params({ userId: owner.id })
		await factory.create({ lastUsedAt: new Date(now - API_TOKEN_IDLE_MS - 1) })
		await factory.create({ expiresAt: new Date(now - 1) })
		await factory.create({ revokedAt: new Date(now - 86_400_001) })
		const recent = await factory.create({ revokedAt: new Date(now) })
		expect(sweepApiTokens(db, now)).toBe(3)
		expect(
			db
				.select()
				.from(apiTokensTable)
				.all()
				.map(({ id }) => id),
		).toEqual([recent.id])
	})
})
