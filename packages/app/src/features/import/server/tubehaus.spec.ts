import { file } from 'bun'
import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { hiddenChannelsTable } from '#/server/db/schema/feed'
import {
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	systemPlaylists,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { videosTable } from '#/server/db/schema/youtube'
import { userRowFactory } from '#tests/factories/user'

import { importExport, importUpload, parseUpload, previewOf, sectionsFound } from './file'
import type { JsonRecord } from './formats/common'
import { parseExport } from './formats/detect'

// Synthetic libraries exported by ytlib_export in TubeHaus v2.10.0, with and without a browser library.
const server = file('tests/fixtures/tubehaus-server.json')

const browser = file('tests/fixtures/tubehaus-browser.json')

function backup(data: JsonRecord): Uint8Array {
	return new TextEncoder().encode(
		JSON.stringify({ format: 'tubehaus-backup', version: 1, ...data }),
	)
}

async function newUser(): Promise<string> {
	const user = await userRowFactory
		.transient({ db })
		.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

	db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

	return user.id
}

function history(userId: string) {
	const playlistId = systemPlaylistId(userId, 'history')

	return db
		.select()
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.get()
}

function duration(videoId: string) {
	return db.select().from(videosTable).where(eq(videosTable.id, videoId)).get()?.duration
}

function ratings(userId: string) {
	return db
		.select({ id: videoRatingsTable.videoId, value: videoRatingsTable.value })
		.from(videoRatingsTable)
		.where(eq(videoRatingsTable.userId, userId))
		.orderBy(videoRatingsTable.videoId)
		.all()
}

describe('TubeHaus backup', () => {
	it('offers each list separately and keeps the watch time, channel and playlist order', async () => {
		const parsed = await parseUpload(server)

		expect(previewOf(parsed)).toEqual({
			format: 'TubeHaus',
			counts: {
				subscriptions: 1,
				playlists: 1,
				history: 1,
				watchLater: 2,
				liked: 2,
				dislikes: 1,
				hiddenChannels: 1,
			},
			positions: 1,
			errors: [],
		})
		expect(parsed.history.items).toMatchObject([
			{
				videoId: 'tubehaus00A',
				title: 'Winter salad',
				channelId: 'UCtttttttttttttttttttttt',
				channelTitle: 'Test kitchen',
				watchedAt: 1_700_000_100_000,
				progress: 50,
				duration: 200,
			},
		])
		expect(parsed.playlists.items).toMatchObject([
			{
				kind: null,
				title: 'Recipes',
				videos: [
					{ videoId: 'tubehaus00E', addedAt: 1_700_000_300_000 },
					{ videoId: 'tubehaus00A', addedAt: 1_700_000_299_999 },
				],
			},
		])
		expect(parsed.liked?.items[0]?.addedAt).toBe(1_700_000_400_000)
	})

	it('reads a browser backup with both watched markers and positions that outlived history', async () => {
		const parsed = await parseUpload(browser)

		expect(sectionsFound(parsed)).toEqual(['history'])
		expect(parsed.history.items).toMatchObject([
			{ videoId: 'tubehaus00E', playerDuration: 320, progress: 320 },
			{ videoId: 'tubehaus00M', playerDuration: undefined, progress: null },
			{ videoId: 'tubehaus00Q', playerDuration: 90, progress: 45, watchedAt: 1_700_000_400_000 },
		])
	})

	it('rejects a newer backup before trying other JSON formats', async () => {
		const newer = backup({ version: 2, subscriptions: [] })

		const failure = await parseExport(newer).catch((error) => error)

		expect(failure).toHaveProperty('name', 'TakeoutFormatError')
		expect(failure).toHaveProperty(
			'message',
			expect.stringContaining('Unsupported TubeHaus backup version'),
		)
	})

	it('counts malformed IDs and positions without losing a good watch', async () => {
		const parsed = await parseExport(
			backup({
				subs: { bad: {} },
				hist: [
					{ id: 'bad', at: 1 },
					{ id: 'tubehaus00A', at: 2 },
				],
				pos: { tubehaus00A: [-1, 50, 2], tubehaus00E: [5, 30], bad: [5, 30, 2] },
				likes: [{ id: 'bad' }],
				wl: [null],
				dislikes: ['tubehaus003'],
				blocked: { bad: 'Unknown' },
				playlists: { bad: { title: 'Broken', items: [{}] } },
			}),
		)

		expect(parsed).toMatchObject({
			subscriptions: { skipped: 1 },
			playlists: { skipped: 1 },
			history: { skipped: 4, items: [{ videoId: 'tubehaus00A', watchedAt: 2000 }] },
			liked: { skipped: 1 },
			watchLater: { skipped: 1 },
			dislikes: { skipped: 1 },
			hiddenChannels: { skipped: 1 },
		})
	})

	it('stores only the choices, then merges the full backup idempotently', async () => {
		const userId = await newUser()
		const parsed = await parseUpload(server)

		const selected = await importUpload(userId, parsed, { selected: ['dislikes'] })

		expect(selected.added).toBe(1)
		expect(ratings(userId)).toEqual([{ id: 'tubehaus00I', value: -1 }])
		expect(history(userId)).toBeUndefined()
		expect(
			db.select().from(hiddenChannelsTable).where(eq(hiddenChannelsTable.userId, userId)).all(),
		).toEqual([])

		const bytes = await server.bytes()
		const first = await importExport(userId, bytes)
		const before = history(userId)
		const second = await importExport(userId, bytes)

		expect(first).toMatchObject({ added: 9, existing: 1, skipped: 0 })
		expect(second).toMatchObject({ added: 0, existing: 10, skipped: 0 })
		expect(history(userId)).toEqual(before)
		expect(before).toMatchObject({ progress: 50, addedAt: new Date(1_700_000_100_000) })
		expect(ratings(userId)).toEqual([
			{ id: 'tubehaus00A', value: 1 },
			{ id: 'tubehaus00E', value: 1 },
			{ id: 'tubehaus00I', value: -1 },
		])
		expect(
			db.select().from(subscriptionsTable).where(eq(subscriptionsTable.userId, userId)).get(),
		).toMatchObject({
			channelId: 'UCtttttttttttttttttttttt',
			createdAt: new Date(1_700_000_000_000),
		})
	})

	it('uses the newer position even after seeking back and preserves it across older imports', async () => {
		const userId = await newUser()
		const older = backup({ pos: { tubehaus00U: [75, 200, 100] } })
		const newer = backup({ pos: { tubehaus00U: [30, 200, 200] } })

		await importExport(userId, older)
		await importExport(userId, newer)
		await importExport(userId, older)
		expect(history(userId)).toMatchObject({ progress: 30, addedAt: new Date(200_000) })
		expect(duration('tubehaus00U')).toBe(200)

		await importExport(userId, backup({ pos: { tubehaus00U: [1, 1, 300] } }))
		expect(history(userId)).toMatchObject({ progress: null, addedAt: new Date(300_000) })
	})

	it('merges watches and positions independently and uses the player duration', async () => {
		const userId = await newUser()
		const id = 'tubehaus00Y'
		const first = backup({ hist: [{ id, at: 150, len: 60 }], pos: { [id]: [75, 120, 100] } })

		await importExport(userId, first)
		expect(history(userId)).toMatchObject({
			addedAt: new Date(150_000),
			progress: 75,
			progressAt: new Date(100_000),
		})
		expect(duration(id)).toBe(120)

		await importExport(userId, backup({ hist: [{ id, at: 300 }] }))
		await importExport(userId, backup({ pos: { [id]: [35, 120, 200] } }))
		await importExport(userId, first)
		expect(history(userId)).toMatchObject({
			addedAt: new Date(300_000),
			progress: 35,
			progressAt: new Date(200_000),
		})
	})

	it('only lets a newer position correct an unfetched duration', async () => {
		const userId = await newUser()
		const id = 'tubehaus00g'

		await importExport(userId, backup({ hist: [{ id, at: 90, len: 60 }] }))
		await importExport(userId, backup({ pos: { [id]: [75, 120, 100] } }))
		expect(history(userId)?.progress).toBe(75)
		expect(duration(id)).toBe(120)

		await importExport(userId, backup({ pos: { [id]: [40, 60, 95] } }))
		expect(duration(id)).toBe(120)

		db.update(videosTable).set({ updatedAt: new Date() }).where(eq(videosTable.id, id)).run()
		await importExport(userId, backup({ pos: { [id]: [50, 200, 110] } }))
		expect(history(userId)?.progress).toBe(50)
		expect(duration(id)).toBe(120)
	})

	it('fills missing details for a video that was already liked', async () => {
		const userId = await newUser()
		const id = 'tubehaus00c'

		await importExport(userId, backup({ likes: [{ id }] }))
		const result = await importExport(userId, backup({ likes: [{ id, title: 'Bread', len: 60 }] }))

		expect(result).toMatchObject({ added: 0, existing: 1 })
		expect(db.select().from(videosTable).where(eq(videosTable.id, id)).get()).toMatchObject({
			title: 'Bread',
			duration: 60,
		})
	})

	it('keeps local ratings and never merges a backup into a public playlist', async () => {
		const userId = await newUser()

		db.insert(playlistsTable).values({ userId, title: 'Recipes', privacy: 'public' }).run()
		await importExport(
			userId,
			backup({ likes: [{ id: 'tubehaus00I' }], dislikes: ['tubehaus00A'] }),
		)
		await importExport(userId, await server.bytes())

		expect(ratings(userId)).toEqual([
			{ id: 'tubehaus00A', value: -1 },
			{ id: 'tubehaus00E', value: 1 },
			{ id: 'tubehaus00I', value: 1 },
		])

		const lists = db.select().from(playlistsTable).where(eq(playlistsTable.userId, userId)).all()

		expect(lists.find((list) => list.title === 'Recipes')?.videoCount).toBe(0)
		expect(lists.find((list) => list.title === 'Recipes (imported)')).toMatchObject({
			privacy: 'private',
			videoCount: 2,
		})
	})
})
