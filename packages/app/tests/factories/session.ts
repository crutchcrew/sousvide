import { Factory } from 'fishery'

import { sessionsTable } from '#/server/db/schema/users'

import type { DbFactoryParams } from './db'

export const sessionFactory = Factory.define<
	typeof sessionsTable.$inferSelect,
	DbFactoryParams<typeof sessionsTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('sessionFactory.create requires a db transient')
		}

		return db.insert(sessionsTable).values(row).returning().get()
	})

	return {
		id: `${sequence}`.padStart(64, '0'),
		userId: `${sequence}`.padStart(16, '0'),
		expiresAt: new Date(Date.UTC(2026, 0, 2) + sequence),
		createdAt: new Date(Date.UTC(2026, 0, 1) + sequence),
		lastUsedAt: null,
		revokedAt: null,
		userAgent: null,
		client: 'web',
		deviceName: null,
		appVersion: null,

		...transientParams.attributes?.(sequence),
	}
})
