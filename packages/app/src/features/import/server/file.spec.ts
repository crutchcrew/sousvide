import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it, setSystemTime, vi } from 'bun:test'

import { and, asc, eq } from 'drizzle-orm'
import { strToU8, zipSync } from 'fflate'

import { db } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	systemPlaylistId,
	systemPlaylists,
} from '#/server/db/schema/library'
import { userRowFactory } from '#tests/factories/user'

import { importExport, importTakeout } from './file'
import { historyEntry } from './formats/common'
import { importHistory } from './store'

/** An Invidious export holding one playlist. */
function invidious(title: string, videoIds: string[]): Uint8Array {
	return new TextEncoder().encode(JSON.stringify({ playlists: [{ title, videos: videoIds }] }))
}

/** A NewPipe database holding one playlist, its rows written in reverse to show `join_index` decides. */
function newPipe(title: string, videoIds: string[]): Uint8Array {
	const database = new Database(':memory:')

	try {
		database.run(
			'CREATE TABLE subscriptions (service_id INTEGER, url TEXT, name TEXT); CREATE TABLE streams (uid INTEGER, service_id INTEGER, url TEXT, title TEXT); CREATE TABLE stream_history (stream_id INTEGER, access_date INTEGER); CREATE TABLE playlists (uid INTEGER, name TEXT); CREATE TABLE playlist_stream_join (playlist_id INTEGER, stream_id INTEGER, join_index INTEGER)',
		)
		database.run('INSERT INTO playlists VALUES (1, ?)', [title])

		for (const [index, id] of videoIds.entries()) {
			database.run('INSERT INTO streams VALUES (?, 0, ?, NULL)', [
				index + 1,
				`https://www.youtube.com/watch?v=${id}`,
			])
		}

		for (const [index] of [...videoIds.entries()].toReversed()) {
			database.run('INSERT INTO playlist_stream_join VALUES (1, ?, ?)', [index + 1, index])
		}

		return database.serialize()
	} finally {
		database.close()
	}
}

function ids(prefix: string, count: number): string[] {
	return Array.from({ length: count }, (_, index) => `${prefix}${`${index}`.padStart(10, '0')}`)
}

function playlistOrder(userId: string, title: string): string[] {
	return db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.innerJoin(playlistsTable, eq(playlistsTable.id, playlistVideosTable.playlistId))
		.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, title)))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
		.map((row) => row.videoId)
}

async function newUser(): Promise<string> {
	const user = await userRowFactory
		.transient({ db })
		.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

	db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

	return user.id
}

describe('import file', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('Invidious re-import preserves stored history rows and real timestamps', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()
		await importHistory(user.id, [historyEntry('abcdefghijk', 1000)])
		const playlistId = systemPlaylistId(user.id, 'history')

		const bytes = new TextEncoder().encode(
			JSON.stringify({ watch_history: ['abcdefghijk', 'lmnopqrstuv', 'ABCDEFGHIJK'] }),
		)

		const first = await importExport(user.id, bytes)

		const before = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, playlistId))
			.orderBy(playlistVideosTable.videoId)
			.all()

		expect(first.sections?.history).toEqual({ added: 2, existing: 1, skipped: 0 })
		expect(before.find((row) => row.videoId === 'abcdefghijk')?.addedAt).toEqual(new Date(1000))
		// The second import would advance synthetic times without the insert-only policy.
		vi.useFakeTimers()
		setSystemTime(Date.now() + 1000)
		const second = await importExport(user.id, bytes)

		const after = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, playlistId))
			.orderBy(playlistVideosTable.videoId)
			.all()

		expect(second.sections?.history).toEqual({ added: 0, existing: 3, skipped: 0 })
		expect(after).toEqual(before)
	})

	it('timestamped history retains the default latest-watch merge', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()
		await importHistory(user.id, [historyEntry('abcdefghijk', 1000)])
		const counts = await importHistory(user.id, [historyEntry('abcdefghijk', 2000)])

		const row = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, systemPlaylistId(user.id, 'history')))
			.get()

		expect(counts).toEqual({ added: 0, existing: 1, capped: 0 })
		expect(row).toMatchObject({ addedAt: new Date(2000) })
	})

	it('a Takeout import given a signal that is already aborted reads nothing further and saves nothing', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

		const history = JSON.stringify([
			{
				header: 'YouTube',
				titleUrl: 'https://www.youtube.com/watch?v=abcdefghijA',
				time: '2026-10-01T10:00:00Z',
			},
		])

		const archive = new Blob([
			zipSync({ 'Takeout/YouTube and YouTube Music/history/watch-history.json': strToU8(history) }),
		])

		let rejected: Error | null = null

		try {
			await importTakeout(user.id, archive, AbortSignal.abort())
		} catch (error) {
			rejected = error instanceof Error ? error : null
		}

		const saved = db
			.select()
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, systemPlaylistId(user.id, 'history')))
			.all()

		expect(rejected).toHaveProperty('name', 'AbortError')
		expect(saved).toHaveLength(0)
	})

	describe('keeps the order of a playlist from a format that gives positions', () => {
		for (const [format, encode] of [
			['Invidious', invidious],
			['NewPipe', newPipe],
		] as const) {
			it(`${format}: a playlist longer than one transaction comes back in source order`, async () => {
				const userId = await newUser()
				// Over two transaction chunks (200 rows each).
				const source = ids('a', 450)

				await importExport(userId, encode('Ordered', source))

				expect(playlistOrder(userId, 'Ordered')).toEqual(source)
			})

			it(`${format}: a re-import puts the new videos on top in source order and keeps the stored order`, async () => {
				const userId = await newUser()

				await importExport(userId, encode('Mixed', ids('a', 3)))

				// A manual order, unlike the source's: the last video first.
				const playlistId =
					db
						.select({ id: playlistsTable.id })
						.from(playlistsTable)
						.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, 'Mixed')))
						.get()?.id ?? ''

				const stored = ['a0000000002', 'a0000000000', 'a0000000001']

				for (const [index, videoId] of stored.entries()) {
					db.update(playlistVideosTable)
						.set({ rank: `a${index}` })
						.where(
							and(
								eq(playlistVideosTable.playlistId, playlistId),
								eq(playlistVideosTable.videoId, videoId),
							),
						)
						.run()
				}

				// New videos around and between the stored ones, over two transaction chunks.
				const added = ids('b', 250)
				const reimport = [...added.slice(0, 100), 'a0000000001', ...added.slice(100), 'a0000000000']

				const result = await importExport(userId, encode('Mixed', reimport))

				expect(result.sections?.playlists).toMatchObject({ added: 250, existing: 2 })
				expect(playlistOrder(userId, 'Mixed')).toEqual([...added, ...stored])
			})
		}
	})
})
