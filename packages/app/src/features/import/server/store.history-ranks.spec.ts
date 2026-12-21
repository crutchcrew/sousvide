/**
 * Which history keys `importHistory` writes. Re-ranking rewrites keys across the whole history, so an
 * import that moves nothing must write none. A temporary trigger counts every write of a history key.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { and, asc, eq } from 'drizzle-orm'

import { db, sqlite } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	systemPlaylistId,
	systemPlaylists,
} from '#/server/db/schema/library'
import { rankAtTop } from '#/server/playlist-rank'
import { userRowFactory } from '#tests/factories/user'
import { rejectedConstraint } from '#tests/helpers/constraint'

import { historyEntry } from './formats/common'
import { insertVideos } from './metadata'
import { importHistory } from './store'

/** The history as it is listed: the smallest rank first. */
function order(historyId: string): string[] {
	return db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, historyId))
		.orderBy(asc(playlistVideosTable.rank), asc(playlistVideosTable.videoId))
		.all()
		.map((row) => row.videoId)
}

function rankWrites(historyId: string): number {
	const row = sqlite
		.query<{ count: number }, [string]>(
			'SELECT count(*) AS count FROM rank_writes WHERE playlistId = ?',
		)
		.get(historyId)

	return row?.count ?? -1
}

/** `count` watches one second apart from `from` on, oldest first, with ids `<prefix>000…`. */
function watches(prefix: string, count: number, from: number) {
	return Array.from({ length: count }, (_, index) =>
		historyEntry(`${prefix}${`${index}`.padStart(11 - prefix.length, '0')}`, from + index * 1000),
	)
}

describe('importHistory key writes', () => {
	// The default database outlives a run, so every spec gets a fresh user.
	let userId = ''
	let historyId = ''

	/** A history of `count` known watches, re-ranked, with no key writes counted yet. */
	async function seeded(count: number): Promise<string[]> {
		await importHistory(userId, watches('known', count, 1_000_000))
		sqlite.run('DELETE FROM rank_writes')

		return order(historyId)
	}

	function progressOf(videoId: string) {
		return db
			.select({ progress: playlistVideosTable.progress })
			.from(playlistVideosTable)
			.where(
				and(
					eq(playlistVideosTable.playlistId, historyId),
					eq(playlistVideosTable.videoId, videoId),
				),
			)
			.get()
	}

	beforeEach(async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		userId = user.id
		historyId = systemPlaylistId(userId, 'history')
		db.insert(playlistsTable).values(systemPlaylists(userId)).run()

		sqlite.run('CREATE TEMP TABLE IF NOT EXISTS rank_writes (playlistId TEXT NOT NULL)')
		sqlite.run('DELETE FROM rank_writes')
		sqlite.run(`
			CREATE TEMP TRIGGER IF NOT EXISTS count_rank_writes AFTER UPDATE OF rank ON playlist_videos
			BEGIN INSERT INTO rank_writes VALUES (NEW.playlistId); END
		`)
	})

	afterEach(() => {
		sqlite.run('DROP TRIGGER IF EXISTS count_rank_writes')
		sqlite.run('DROP TRIGGER IF EXISTS fail_insert')
	})

	it('writes none when an Invidious import holds only a known video', async () => {
		const before = await seeded(300)

		const counts = await importHistory(
			userId,
			[historyEntry('known000000', 5_000_000)],
			'insert-only',
		)

		expect([counts, rankWrites(historyId), order(historyId)]).toEqual([
			{ added: 0, existing: 1, capped: 0 },
			0,
			before,
		])
	})

	it('writes none when no imported watch is later than the stored one', async () => {
		const before = await seeded(300)

		await importHistory(userId, [
			historyEntry('known000000', 1_000_000),
			// An older watch that brings a newer position: the position is saved, the order is not touched.
			{ ...historyEntry('known000001', 500), progress: 42, progressAt: 9_000_000 },
		])

		expect([rankWrites(historyId), order(historyId), progressOf('known000001')]).toEqual([
			0,
			before,
			{ progress: 42 },
		])
	})

	it('places new and moved watches by time', async () => {
		await seeded(3)

		await importHistory(userId, [
			// Older than every stored watch: it lands at the bottom.
			historyEntry('fresh000001', 1000),
			// Between the stored watches.
			historyEntry('fresh000002', 1_001_500),
			// A later watch of the oldest stored video moves it to the top.
			historyEntry('known000000', 9_000_000),
		])

		expect(order(historyId)).toEqual([
			'known000000',
			'known000002',
			'fresh000002',
			'known000001',
			'fresh000001',
		])
	})

	it('writes only the keys that change when it re-ranks', async () => {
		const before = await seeded(300)

		// Older than every stored watch: only the new row's key changes, from the top to the bottom.
		await importHistory(userId, [historyEntry('fresh000001', 1000)])

		expect([rankWrites(historyId), order(historyId)]).toEqual([1, [...before, 'fresh000001']])
	})

	it('places a watch recorded between chunks that the import then moves', async () => {
		await seeded(200)

		// The first chunk holds the 200 known videos and changes nothing; the second raises racer000001.
		const task = importHistory(userId, [
			...watches('known', 200, 1000),
			historyEntry('racer000001', 9_000_000),
		])

		// The first chunk has run and the import yields: two watches are recorded, each on top.
		insertVideos([{ videoId: 'racer000001' }, { videoId: 'racer000002' }])

		for (const [videoId, addedAt] of [
			['racer000001', 5_000_000],
			['racer000002', 5_000_001],
		] as const) {
			db.insert(playlistVideosTable)
				.values({
					playlistId: historyId,
					videoId,
					rank: rankAtTop(historyId, db),
					addedAt: new Date(addedAt),
				})
				.run()
		}

		await task

		expect(order(historyId).slice(0, 3)).toEqual(['racer000001', 'racer000002', 'known000199'])
	})

	it('still re-ranks what got in when a later chunk fails', async () => {
		await seeded(2)
		// The second chunk holds the oldest watches; its first insert aborts it.
		sqlite.run(`
			CREATE TEMP TRIGGER fail_insert BEFORE INSERT ON playlist_videos
			WHEN NEW.videoId = 'older000000'
			BEGIN SELECT RAISE(ABORT, 'chunk failed'); END
		`)

		const older = watches('older', 250, 1000)
		const task = importHistory(userId, older, 'insert-only')

		// Without the re-rank the first chunk would sit above the two newer stored watches.
		expect([await rejectedConstraint(task), order(historyId)]).toEqual([
			'chunk failed',
			[
				'known000001',
				'known000000',
				// The newest 200: the first chunk.
				...older
					.slice(50)
					.map((entry) => entry.videoId)
					.toReversed(),
			],
		])
	})
})
