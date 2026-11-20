import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

import type { ChannelInfo } from '#/server/channel'
import { channelsTable } from '#/server/db/schema/youtube'

import type { DbFactoryParams } from './db'

export const channelFactory = Factory.define<
	typeof channelsTable.$inferSelect,
	DbFactoryParams<typeof channelsTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('channelFactory.create requires a db transient')
		}

		return db.insert(channelsTable).values(row).returning().get()
	})

	return {
		id: `UC${`${sequence}`.padStart(22, '0')}`,
		title: faker.company.name(),
		handle: null,
		avatarUrl: null,
		deleted: false,
		hasStreams: null,
		refreshedAt: null,
		createdAt: new Date(Date.UTC(2026, 0, 1) + sequence),

		...transientParams.attributes?.(sequence),
	}
})

export const channelInfoFactory = Factory.define<ChannelInfo>(({ sequence }) => ({
	id: `UC${`${sequence}`.padStart(22, '0')}`,
	handle: null,
	displayName: faker.company.name(),
	avatarUrl: null,
}))
