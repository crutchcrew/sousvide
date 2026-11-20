/**
 * The `playlist_rank` migration on a database with rows: it must keep every playlist's displayed
 * order, and everything about `playlist_videos` that drizzle can't declare.
 */

import { file, Glob } from 'bun'
import { Database } from 'bun:sqlite'
import { beforeAll, describe, expect, it } from 'bun:test'
import path from 'node:path'

import { generateKeyBetween } from 'fractional-indexing'

const MIGRATIONS = path.join(import.meta.dir, '../../db/migrations')

const RANK_MIGRATION = '20261114220247_playlist_rank'

const sqlite = new Database(':memory:')

async function apply(folder: string): Promise<void> {
	const text = await file(path.join(MIGRATIONS, folder, 'migration.sql')).text()

	for (const statement of text.split('--> statement-breakpoint')) {
		sqlite.run(statement)
	}
}

interface Entry {
	playlistId: string
	videoId: string
	addedAt: number
	progress: number | null
}

/** Every playlist as it is listed, by the `ORDER BY` of the loader before or after the migration. */
function listed(orderBy: string): Entry[] {
	return sqlite
		.query<Entry, []>(
			`SELECT playlistId, videoId, addedAt, progress FROM playlist_videos ORDER BY playlistId, ${orderBy}`,
		)
		.all()
}

function videoCounts(): { id: string; videoCount: number }[] {
	return sqlite
		.query<{ id: string; videoCount: number }, []>(
			'SELECT id, videoCount FROM playlists ORDER BY id',
		)
		.all()
}

function names(type: 'trigger' | 'index'): string[] {
	return sqlite
		.query<{ name: string }, [string]>(
			`SELECT name FROM sqlite_master WHERE type = ? AND tbl_name = 'playlist_videos' ORDER BY name`,
		)
		.all(type)
		.map((row) => row.name)
}

function rating(videoId: string): number | null {
	return (
		sqlite
			.query<{ value: number }, [string]>(
				`SELECT value FROM video_ratings WHERE userId = 'alice' AND videoId = ?`,
			)
			.get(videoId)?.value ?? null
	)
}

describe('playlist_rank migration', () => {
	let before: Entry[] = []
	let countsBefore: { id: string; videoCount: number }[] = []

	beforeAll(async () => {
		const folders = [...new Glob('*/migration.sql').scanSync(MIGRATIONS)]
			.map((entry) => path.dirname(entry))
			.toSorted()

		for (const folder of folders.slice(0, folders.indexOf(RANK_MIGRATION))) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Migrations apply in order.
			await apply(folder)
		}

		sqlite.run(
			`INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('alice', 'alice', 'x', 0, 0)`,
		)

		sqlite.run(`
			INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES
				('HLalice', 'alice', 'history', 'History', 0, 0),
				('LLalice', 'alice', 'liked', 'Liked videos', 0, 0),
				('WLalice', 'alice', 'watch_later', 'Watch later', 0, 0),
				('ties', 'alice', NULL, 'Ties', 0, 0),
				('gaps', 'alice', NULL, 'Gaps', 0, 0),
				('empty', 'alice', NULL, 'Empty', 0, 0)
		`)

		sqlite.run(`
			WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 3999)
			INSERT INTO videos (id) SELECT printf('video%06d', i) FROM n
		`)

		// History: 4000 watches a second apart, past the three-digit carry of base62 (3844).
		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, position, addedAt, progress)
			SELECT 'HLalice', id, 1700000000000 + rowid * 1000, 1700000000000 + rowid * 1000, rowid % 7 FROM videos
		`)

		// Ties: 100 videos on 10 positions, as a copy and same-millisecond adds leave them.
		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, position, addedAt)
			SELECT 'ties', id, rowid % 10, 5 FROM videos WHERE rowid <= 100
		`)

		// Gaps: a reordered playlist, with midpoints, a renumbered run and timestamps side by side.
		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, position, addedAt)
			SELECT 'gaps', id,
				CASE rowid % 4 WHEN 0 THEN rowid WHEN 1 THEN rowid * 65536 WHEN 2 THEN 1700000000000 + rowid ELSE -rowid END,
				rowid
			FROM videos WHERE rowid <= 70
		`)

		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, position, addedAt)
			SELECT 'LLalice', id, 1700000000000 + rowid, 1700000000000 + rowid FROM videos WHERE rowid <= 3
		`)

		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, position, addedAt)
			VALUES ('WLalice', 'video000001', 1700000000000, 1700000000000)
		`)

		before = listed('position DESC, videoId ASC')
		countsBefore = videoCounts()

		await apply(RANK_MIGRATION)
	})

	describe('order', () => {
		it('lists every playlist in the order it had, with its entries unchanged', () => {
			expect(listed('rank ASC, videoId ASC')).toEqual(before)
		})

		it('gives every entry of a playlist its own key, ties included', () => {
			const perPlaylist = sqlite
				.query<{ entries: number; ranks: number }, []>(
					'SELECT count(*) AS entries, count(DISTINCT rank) AS ranks FROM playlist_videos GROUP BY playlistId',
				)
				.all()

			expect(perPlaylist.every((row) => row.entries === row.ranks)).toBe(true)
		})

		it('writes valid keys: a new one fits above, below and between any two neighbours', () => {
			const ranks = sqlite
				.query<{ rank: string }, []>(
					`SELECT rank FROM playlist_videos WHERE playlistId = 'HLalice' ORDER BY rank`,
				)
				.all()
				.map((row) => row.rank)

			const between = ranks.slice(1).map((rank, index) => generateKeyBetween(ranks[index], rank))

			expect([
				ranks.slice(0, 2),
				ranks.at(61),
				ranks.at(3843),
				ranks.at(-1),
				generateKeyBetween(null, ranks[0]),
				generateKeyBetween(ranks.at(-1), null),
				between.every((key, index) => (ranks[index] ?? '') < key && key < (ranks[index + 1] ?? '')),
			]).toEqual([['d0001', 'd0002'], 'd0010', 'd0100', 'd012W', 'd0000', 'd012X', true])
		})
	})

	describe('table', () => {
		it('stays WITHOUT ROWID, with rank in place of position', () => {
			const table = sqlite
				.query<{ sql: string }, []>(`SELECT sql FROM sqlite_master WHERE name = 'playlist_videos'`)
				.get()

			const columns = sqlite
				.query<{ name: string; notnull: number }, []>(`PRAGMA table_info('playlist_videos')`)
				.all()

			expect([
				table?.sql.endsWith('WITHOUT ROWID'),
				columns.map(({ name, notnull }) => ({ name, notnull })),
			]).toEqual([
				true,
				[
					{ name: 'playlistId', notnull: 1 },
					{ name: 'videoId', notnull: 1 },
					{ name: 'rank', notnull: 1 },
					{ name: 'addedAt', notnull: 1 },
					{ name: 'progress', notnull: 0 },
				],
			])
		})

		it('has the (playlistId, rank) index and not the position one', () => {
			expect(names('index')).toEqual(['playlist_videos_rank'])
		})

		it('keeps all four triggers', () => {
			expect(names('trigger')).toEqual([
				'liked_videos_delete',
				'liked_videos_insert',
				'playlist_videos_delete',
				'playlist_videos_insert',
			])
		})

		it('leaves every videoCount as it was, and no foreign key broken', () => {
			expect([videoCounts(), sqlite.query('PRAGMA foreign_key_check').all()]).toEqual([
				countsBefore,
				[],
			])
		})
	})

	describe('triggers after the migration', () => {
		it('set the rating to 1 and count the video when it is added to LL', () => {
			sqlite.run(`
				INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
				VALUES ('LLalice', 'video000100', 'd0000', 1800000000000)
			`)

			expect([rating('video000100'), videoCounts().find((row) => row.id === 'LLalice')]).toEqual([
				1,
				{ id: 'LLalice', videoCount: 4 },
			])
		})

		it('clear the rating and the count when it is removed from LL', () => {
			sqlite.run(
				`DELETE FROM playlist_videos WHERE playlistId = 'LLalice' AND videoId = 'video000100'`,
			)

			expect([rating('video000100'), videoCounts().find((row) => row.id === 'LLalice')]).toEqual([
				0,
				{ id: 'LLalice', videoCount: 3 },
			])
		})
	})
})
