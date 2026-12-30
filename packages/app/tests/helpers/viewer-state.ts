import { db } from '#/server/db'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { toUser, type User } from '#/server/user'
import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'

/* The default database outlives a run, so every row gets a fresh id. */
export function freshId(length: number): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, length)
}

export async function createUser(preferences: Partial<User['preferences']> = {}): Promise<User> {
	const id = freshId(16)

	const row = await userRowFactory.transient({ db }).create({
		id,
		username: `viewer-${id}`,
		preferences: { ...DEFAULT_PREFERENCES, ...preferences },
	})

	await playlistFactory.transient({ db, systemUserId: id }).createList(3, { userId: id })

	return toUser(row)
}
