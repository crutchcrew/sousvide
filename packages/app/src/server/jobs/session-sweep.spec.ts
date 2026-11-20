import { describe, expect, it } from 'bun:test'

import { eq, lt } from 'drizzle-orm'

import { sessionFactory } from '#tests/factories/session'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { sessionsTable } from '../db/schema/users'

const { db } = createTestDb()

/**
 * Mimics what the session-sweep job does.
 */
function sweepSessions(now = new Date()): number {
	return db.delete(sessionsTable).where(lt(sessionsTable.expiresAt, now)).run().changes
}

describe('session sweep', () => {
	it('removes expired sessions and keeps live ones', async () => {
		const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
		const now = new Date()
		// oxlint-disable-next-line eslint/no-inline-comments
		const pastExpiry = new Date(now.getTime() - 1000) // 1 s ago
		// oxlint-disable-next-line eslint/no-inline-comments
		const futureExpiry = new Date(now.getTime() + 60_000) // 1 min from now

		const liveSession = await sessionFactory
			.transient({ db })
			.create({ userId: testUser.id, expiresAt: futureExpiry })

		await sessionFactory
			.transient({ db })
			.createList(2, { userId: testUser.id, expiresAt: pastExpiry })

		const removed = sweepSessions(now)
		expect(removed).toBe(2)

		const remaining = db
			.select({ id: sessionsTable.id })
			.from(sessionsTable)
			.where(eq(sessionsTable.userId, testUser.id))
			.all()

		expect(remaining).toHaveLength(1)
		expect(remaining[0].id).toBe(liveSession.id)
	})

	it('does nothing when all sessions are live', async () => {
		const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
		const now = new Date()
		const future = new Date(now.getTime() + 60_000)

		await sessionFactory.transient({ db }).create({
			userId: testUser.id,
			expiresAt: future,
		})

		const removed = sweepSessions(now)
		expect(removed).toBe(0)
	})

	it('removes all sessions when all are expired', async () => {
		const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
		const now = new Date()
		const past = new Date(now.getTime() - 1000)

		await sessionFactory.transient({ db }).createList(2, { userId: testUser.id, expiresAt: past })

		const removed = sweepSessions(now)
		expect(removed).toBe(2)
		expect(
			db.select().from(sessionsTable).where(eq(sessionsTable.userId, testUser.id)).all(),
		).toHaveLength(0)
	})
})
