import { Factory } from 'fishery'

import { apiTokensTable } from '#/server/db/schema/users'

import type { DbFactoryParams } from './db'

export const apiTokenRowFactory = Factory.define<
	typeof apiTokensTable.$inferSelect,
	DbFactoryParams<typeof apiTokensTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('apiTokenRowFactory.create requires a db transient')
		}

		return db.insert(apiTokensTable).values(row).returning().get()
	})

	return {
		id: `${sequence}`.padStart(16, '0'),
		userId: `${sequence}`.padStart(16, '0'),
		hash: `${sequence}`.padStart(64, '0'),
		scopes: [':*'],
		label: 'Test app',
		createdAt: new Date(),
		lastUsedAt: new Date(),
		expiresAt: null,
		revokedAt: null,
		...transientParams.attributes?.(sequence),
	}
})
