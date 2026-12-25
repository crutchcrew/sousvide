/** The `subscription_groups` migration on a database with accounts in it. */

import { file, Glob } from 'bun'
import { Database } from 'bun:sqlite'
import { beforeAll, describe, expect, it } from 'bun:test'
import path from 'node:path'

import { drizzle } from 'drizzle-orm/bun-sqlite'

import { userFactory } from '#tests/factories/user'

import { listSubscriptionVideos } from './feed'
import { listSubscriptionGroups } from './subscription-groups'

const MIGRATIONS = path.join(import.meta.dir, '../../../db/migrations')

const GROUPS_MIGRATION = '_subscription_groups'

const sqlite = new Database(':memory:')

const db = drizzle({ client: sqlite })

async function apply(folder: string): Promise<void> {
	const text = await file(path.join(MIGRATIONS, folder, 'migration.sql')).text()

	for (const statement of text.split('--> statement-breakpoint')) {
		sqlite.run(statement)
	}
}

function accounts() {
	return {
		users: sqlite.query('SELECT * FROM users ORDER BY id').all(),
		subscriptions: sqlite.query('SELECT * FROM subscriptions ORDER BY userId, channelId').all(),
	}
}

describe('subscription_groups migration', () => {
	const before = Promise.withResolvers<ReturnType<typeof accounts>>()

	beforeAll(async () => {
		const folders = [...new Glob('*/migration.sql').scanSync(MIGRATIONS)]
			.map((entry) => path.dirname(entry))
			.toSorted()

		const added = folders.findIndex((folder) => folder.endsWith(GROUPS_MIGRATION))

		for (const folder of folders.slice(0, added)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Migrations apply in order.
			await apply(folder)
		}

		sqlite.run(`
			INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES
				('alice', 'alice', 'x', 1, 1), ('bob', 'bob', 'y', 2, 2)
		`)
		sqlite.run(`
			INSERT INTO channels (id, title, deleted, createdAt) VALUES
				('UCone', 'One', 0, 1), ('UCtwo', 'Two', 0, 1)
		`)
		sqlite.run(`
			INSERT INTO subscriptions (userId, channelId, createdAt) VALUES
				('alice', 'UCone', 10), ('alice', 'UCtwo', 20), ('bob', 'UCone', 30)
		`)
		sqlite.run(`
			INSERT INTO videos (id, channelId, title, type, publishedAt) VALUES
				('videoOne', 'UCone', 'One', 'video', 2000), ('videoTwo', 'UCtwo', 'Two', 'video', 1000)
		`)
		before.resolve(accounts())

		for (const folder of folders.slice(added)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Migrations apply in order.
			await apply(folder)
		}
	})

	it('keeps every account and subscription as it was', async () => {
		expect(accounts()).toEqual(await before.promise)
		expect(sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])
	})

	it.each([
		['alice', ['videoOne', 'videoTwo']],
		['bob', ['videoOne']],
	])('leaves every subscription of %s ungrouped', async (id, expected) => {
		const { videos } = await listSubscriptionVideos(
			userFactory.build({ id }),
			{ since: new Date(0), group: 'ungrouped' },
			db,
		)

		expect(listSubscriptionGroups(id, db)).toEqual([])
		expect(videos.map((video) => video.id)).toEqual(expected)
	})
})
