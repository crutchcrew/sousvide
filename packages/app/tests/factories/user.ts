import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

import { DEFAULT_PREFERENCES, usersTable } from '#/server/db/schema/users'
import type { User } from '#/server/user'

import type { DbFactoryParams } from './db'

export const userFactory = Factory.define<User>(({ sequence }) => ({
	id: `${sequence}`.padStart(16, '0'),
	username: `${faker.internet.username()}${sequence}`,
	displayName: null,
	email: null,
	avatarUrl: null,
	role: 'user',
	preferences: { ...DEFAULT_PREFERENCES, captions: [] },
	createdAt: new Date(Date.UTC(2026, 0, 1) + sequence),
}))

export const userRowFactory = Factory.define<
	typeof usersTable.$inferInsert,
	DbFactoryParams<typeof usersTable.$inferInsert>,
	typeof usersTable.$inferSelect
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('userRowFactory.create requires a db transient')
		}

		return db.insert(usersTable).values(row).returning().get()
	})

	return {
		...userFactory.build({ id: `${sequence}`.padStart(16, '0') }),
		passwordHash: 'x',
		notificationsSeenAt: null,
		createdAt: new Date(Date.UTC(2026, 0, 1) + sequence),
		updatedAt: new Date(Date.UTC(2026, 0, 1) + sequence),

		...transientParams.attributes?.(sequence),
	}
})
