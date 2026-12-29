import { systemPlaylists } from '#/server/db/schema/library'
import type { User } from '#/server/user'
import { playlistFactory } from '#tests/factories/playlist'
import { userFactory, userRowFactory } from '#tests/factories/user'
import type { TestDb } from '#tests/setup/db'

export async function libraryUsers(db: TestDb): Promise<{ alice: User; bob: User }> {
	const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

	const bobRow = await userRowFactory.transient({ db }).create({ displayName: 'Bob' })

	const alice = userFactory.build({ id: aliceRow.id })

	const bob = userFactory.build({ id: bobRow.id })

	return { alice, bob }
}

export async function seedSystemPlaylists(db: TestDb, user: User): Promise<void> {
	for (const row of systemPlaylists(user.id)) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows, seeded in order.
		await playlistFactory.transient({ db }).create(row)
	}
}
