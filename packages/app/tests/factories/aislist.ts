import { Factory } from 'fishery'

import { aislistChannelsTable } from '#/server/db/schema/aislist'

import type { DbFactoryParams } from './db'

export const aislistChannelRowFactory = Factory.define<
	typeof aislistChannelsTable.$inferSelect,
	DbFactoryParams<typeof aislistChannelsTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('aislistChannelRowFactory.create requires a db transient')
		}

		return db.insert(aislistChannelsTable).values(row).returning().get()
	})

	return {
		channelId: `UCaislist${`${sequence}`.padStart(15, '0')}`,
		handle: `@aislist${sequence}`,
		syncedAt: new Date(Date.UTC(2026, 0, 1)),

		...transientParams.attributes?.(sequence),
	}
})
