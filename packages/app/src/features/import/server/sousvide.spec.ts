import { describe, expect, it } from 'bun:test'

import { and, asc, eq } from 'drizzle-orm'

import { db } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	systemPlaylists,
	videoRatingsTable,
	type PLAYLIST_PRIVACY,
} from '#/server/db/schema/library'
import { videosTable } from '#/server/db/schema/youtube'
import { userRowFactory } from '#tests/factories/user'

import { importExport } from './file'
import type { JsonRecord } from './formats/common'
import { parseExport } from './formats/detect'

function backup(data: JsonRecord): Uint8Array {
	return new TextEncoder().encode(
		JSON.stringify({ format: 'sousvide-backup', version: 1, ...data }),
	)
}

function playlist(privacy: string, ...ids: string[]) {
	return {
		title: 'Soups',
		description: 'From the backup',
		privacy,
		videos: ids.map((videoId) => ({ videoId, addedAt: 5 })),
	}
}

async function newUser(): Promise<string> {
	const user = await userRowFactory
		.transient({ db })
		.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

	db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

	return user.id
}

function lists(userId: string) {
	return db
		.select({
			title: playlistsTable.title,
			description: playlistsTable.description,
			privacy: playlistsTable.privacy,
			videoCount: playlistsTable.videoCount,
		})
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId)))
		.orderBy(asc(playlistsTable.title))
		.all()
		.filter(({ title }) => title.startsWith('Soups'))
}

describe('sousvide backup', () => {
	it('rejects a newer version instead of guessing', async () => {
		const failure = await parseExport(backup({ version: 2, playlists: [] })).catch((error) => error)

		expect(failure).toHaveProperty('name', 'TakeoutFormatError')
		expect(failure).toHaveProperty(
			'message',
			expect.stringContaining('Unsupported sousvide backup version'),
		)
	})

	it('counts unusable rows, and keeps a playlist private when its privacy is unreadable', async () => {
		const parsed = await parseExport(
			backup({
				subscriptions: [{ channelId: 'bad' }],
				playlists: [
					{ title: ' ', videos: [] },
					{ title: 'Kept', privacy: 'everyone', videos: [{ videoId: 'bad', addedAt: 1 }, null] },
				],
				history: [
					{ videoId: 'sousvide001' },
					{ videoId: 'sousvide002', watchedAt: 3, progress: -1 },
				],
				liked: 'nothing',
				hiddenVideos: [{ videoId: 'sousvide001', createdAt: 'never' }],
			}),
		)

		expect(parsed).toMatchObject({
			subscriptions: { items: [], skipped: 1 },
			playlists: { items: [{ title: 'Kept', privacy: 'private', videos: [] }], skipped: 3 },
			history: { items: [{ videoId: 'sousvide002', watchedAt: 3, progress: null }], skipped: 1 },
			liked: { items: [], skipped: 0 },
			hiddenVideos: { items: [], skipped: 1 },
		})
	})

	it.each([
		['public', 'public', true],
		['public', 'private', true],
		['unlisted', 'public', false],
		['private', 'unlisted', false],
	] as const)(
		'a %s playlist in the backup and a %s one here: merged %s',
		async (saved, here: (typeof PLAYLIST_PRIVACY)[number], merged) => {
			const userId = await newUser()
			db.insert(playlistsTable).values({ userId, title: 'Soups', privacy: here }).run()
			await importExport(userId, backup({ playlists: [playlist(saved, 'sousvide001')] }))

			const existing = { title: 'Soups', description: '', privacy: here }

			expect(lists(userId)).toEqual(
				merged
					? [{ ...existing, videoCount: 1 }]
					: [
							{ ...existing, videoCount: 0 },
							{
								title: 'Soups (imported)',
								description: 'From the backup',
								privacy: saved,
								videoCount: 1,
							},
						],
			)
		},
	)

	it('puts the missing videos on top in their order and leaves the others where they are', async () => {
		const userId = await newUser()

		await importExport(
			userId,
			backup({ playlists: [playlist('private', 'sousvide001', 'sousvide002')] }),
		)
		await importExport(
			userId,
			backup({
				playlists: [
					playlist('private', 'sousvide004', 'sousvide002', 'sousvide003', 'sousvide001'),
				],
			}),
		)

		const order = db
			.select({ id: playlistVideosTable.videoId })
			.from(playlistVideosTable)
			.innerJoin(playlistsTable, eq(playlistsTable.id, playlistVideosTable.playlistId))
			.where(eq(playlistsTable.userId, userId))
			.orderBy(asc(playlistVideosTable.rank))
			.all()

		expect(order.map(({ id }) => id)).toEqual([
			'sousvide004',
			'sousvide003',
			'sousvide001',
			'sousvide002',
		])
	})

	it('brings back removed ratings and keeps the ones the user has now', async () => {
		const userId = await newUser()
		const ids = ['sousvide001', 'sousvide002', 'sousvide003', 'sousvide004']

		db.insert(videosTable)
			.values(ids.map((id) => ({ id })))
			.onConflictDoNothing()
			.run()
		db.insert(videoRatingsTable)
			.values([
				{ userId, videoId: ids[0], value: 0 },
				{ userId, videoId: ids[1], value: -1 },
				{ userId, videoId: ids[2], value: 0 },
				{ userId, videoId: ids[3], value: 1 },
			])
			.run()

		const result = await importExport(
			userId,
			backup({
				liked: [ids[0], ids[1]].map((videoId) => ({ videoId, addedAt: 7 })),
				dislikes: [ids[2], ids[3]].map((videoId) => ({ videoId, ratedAt: 8 })),
			}),
		)

		const ratings = db
			.select({ value: videoRatingsTable.value })
			.from(videoRatingsTable)
			.where(eq(videoRatingsTable.userId, userId))
			.orderBy(asc(videoRatingsTable.videoId))
			.all()

		expect(ratings.map(({ value }) => value)).toEqual([1, -1, -1, 1])
		expect(result.sections).toMatchObject({
			liked: { added: 1, existing: 1 },
			dislikes: { added: 1, existing: 1 },
		})
	})
})
