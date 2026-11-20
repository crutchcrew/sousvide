import { describe, expect, it, spyOn } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { apiTokensTable, usersTable } from '../../db/schema/users'
import { toUser } from '../../user'
import { createApiTokens, hashApiToken } from './api-tokens'
import { createTokenCache } from './token-cache'

const { db } = createTestDb()

describe('api-tokens', () => {
	it('opaque tokens persist only hashes, resolve warm without reads and revoke immediately', async () => {
		const owner = await userRowFactory.transient({ db }).create()

		const service = createApiTokens({
			database: db,
			cache: createTokenCache(),
			userLoader: () => toUser(owner),
		})

		const issued = service.issue(owner.id, [':feed'], { label: 'Test app' })
		expect(issued.token).toMatch(/^svt_[A-Za-z0-9_-]{43}$/u)
		expect(db.select().from(apiTokensTable).get()).toMatchObject({
			hash: hashApiToken(issued.token),
			scopes: [':feed'],
		})
		service.resolve(issued.token)
		const reads = spyOn(db, 'select')
		expect(service.resolve(issued.token)).toMatchObject({
			user: { id: owner.id },
			apiToken: { id: issued.id, scopes: [':feed'] },
		})
		expect(reads).not.toHaveBeenCalled()
		reads.mockRestore()
		expect(service.revoke(owner.id, issued.id)).toBe(true)
		expect(service.resolve(issued.token)).toBeNull()
	})

	it('idle and absolute expiry are enforced on cached and cold tokens; touches are hourly', async () => {
		const owner = await userRowFactory.transient({ db }).create()
		let now = Date.now()

		const service = createApiTokens({
			database: db,
			cache: createTokenCache(() => now),
			now: () => now,
			userLoader: () => toUser(owner),
		})

		const absolute = service.issue(owner.id, [':*'], {
			label: 'Expiring',
			expiresAt: new Date(now + 1000),
		})

		service.resolve(absolute.token)
		now += 1000
		expect(service.resolve(absolute.token)).toBeNull()
		const idle = service.issue(owner.id, [':*'], { label: 'Idle' })
		service.resolve(idle.token)
		const writes = spyOn(db, 'update')
		service.resolve(idle.token)
		expect(writes).not.toHaveBeenCalled()
		now += 3_600_000
		service.resolve(idle.token)
		expect(writes).toHaveBeenCalledTimes(1)
		writes.mockRestore()
		now += 180 * 86_400_000
		expect(service.resolve(idle.token)).toBeNull()
	})

	it('revoke-all purges cached tokens; another owner cannot revoke them', async () => {
		const owner = await userRowFactory.transient({ db }).create()

		const service = createApiTokens({
			database: db,
			cache: createTokenCache(),
			userLoader: () => toUser(owner),
		})

		const issued = service.issue(owner.id, [':*'], { label: 'App' })
		service.resolve(issued.token)
		expect(service.revoke('other', issued.id)).toBe(false)
		service.revokeAll(owner.id)
		expect(service.resolve(issued.token)).toBeNull()
		db.delete(usersTable).run()
	})
})
