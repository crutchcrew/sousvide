import { Factory } from 'fishery'

import { subscriptionsTable } from '#/server/db/schema/library'

import type { DbFactoryParams } from './db'

export const subscriptionFactory = Factory.define<
	typeof subscriptionsTable.$inferSelect,
	DbFactoryParams<typeof subscriptionsTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('subscriptionFactory.create requires a db transient')
		}

		return db.insert(subscriptionsTable).values(row).returning().get()
	})

	return {
		userId: `${sequence}`.padStart(16, '0'),
		channelId: `UC${`${sequence}`.padStart(22, '0')}`,
		createdAt: new Date(Date.UTC(2026, 0, 1) + sequence),

		...transientParams.attributes?.(sequence),
	}
})
