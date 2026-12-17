/**
 * The `playlist_index_id` migration on a database with rows: every entry gets an id of its own that
 * no rank-based `indexId` from before names, and the table keeps what drizzle can't declare.
 */

import { file, Glob } from 'bun'
import { Database } from 'bun:sqlite'
import { beforeAll, describe, expect, it } from 'bun:test'
import path from 'node:path'

const MIGRATIONS = path.join(import.meta.dir, '../../db/migrations')

const INDEX_ID_MIGRATION = '20261216232135_playlist_index_id'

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
	rank: string
	addedAt: number
	progress: number | null
}

function entries(): Entry[] {
	return sqlite
		.query<Entry, []>(
			'SELECT playlistId, videoId, rank, addedAt, progress FROM playlist_videos ORDER BY playlistId, rank, videoId',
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

function videoCountOf(playlistId: string): number {
	return videoCounts().find((row) => row.id === playlistId)?.videoCount ?? 0
}

function names(type: 'trigger' | 'index'): string[] {
	return sqlite
		.query<{ name: string }, [string]>(
			"SELECT name FROM sqlite_master WHERE type = ? AND tbl_name = 'playlist_videos' ORDER BY name",
		)
		.all(type)
		.map((row) => row.name)
}

function indexIdOf(playlistId: string, videoId: string): string | null {
	return (
		sqlite
			.query<{ indexId: string }, [string, string]>(
				'SELECT indexId FROM playlist_videos WHERE playlistId = ? AND videoId = ?',
			)
			.get(playlistId, videoId)?.indexId ?? null
	)
}

describe('playlist_index_id migration', () => {
	let before: Entry[] = []
	let countsBefore: { id: string; videoCount: number }[] = []

	beforeAll(async () => {
		const folders = [...new Glob('*/migration.sql').scanSync(MIGRATIONS)]
			.map((entry) => path.dirname(entry))
			.toSorted()

		for (const folder of folders.slice(0, folders.indexOf(INDEX_ID_MIGRATION))) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Migrations apply in order.
			await apply(folder)
		}

		sqlite.run(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('alice', 'alice', 'x', 0, 0)",
		)

		sqlite.run(`
			INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES
				('HLalice', 'alice', 'history', 'History', 0, 0),
				('LLalice', 'alice', 'liked', 'Liked videos', 0, 0),
				('mixes', 'alice', NULL, 'Mixes', 0, 0),
				('empty', 'alice', NULL, 'Empty', 0, 0)
		`)

		sqlite.run(`
			WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 4999)
			INSERT INTO videos (id) SELECT printf('video%06d', i) FROM n
		`)

		// History: 5000 entries, the same videos as the playlists below, so ids repeat across playlists.
		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt, progress)
			SELECT 'HLalice', id, printf('d%05d', rowid), 1700000000000 + rowid, rowid % 7 FROM videos
		`)

		// A playlist that started empty: its first add took `a0`, the key whose hex `6130` was its id.
		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
			VALUES ('mixes', 'video000001', 'a0', 1), ('mixes', 'video000002', 'Zz', 2)
		`)

		sqlite.run(`
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
			SELECT 'LLalice', id, printf('a%d', rowid), rowid FROM videos WHERE rowid <= 3
		`)

		before = entries()
		countsBefore = videoCounts()

		await apply(INDEX_ID_MIGRATION)
	})

	describe('ids', () => {
		it('gives every existing entry 16 uppercase hex digits that fit an int64, and no two the same', () => {
			const ids = sqlite
				.query<{ total: number; distinct: number; wellFormed: number }, []>(
					`SELECT count(*) AS total, count(DISTINCT indexId) AS "distinct",
						sum(indexId GLOB '[0-7][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]') AS wellFormed
					FROM playlist_videos`,
				)
				.get()

			expect(ids).toEqual({ total: 5005, distinct: 5005, wellFormed: 5005 })
		})

		it('gives no entry the rank-based id a client could have saved before', () => {
			const matches = sqlite
				.query<{ matches: number }, []>(
					'SELECT count(*) AS matches FROM playlist_videos WHERE indexId = upper(hex(rank))',
				)
				.get()

			expect(matches).toEqual({ matches: 0 })
		})

		it('gives a row written afterwards an id of its own, from any writer', () => {
			sqlite.run(`
				INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
				VALUES ('empty', 'video000001', 'a0', 3), ('empty', 'video000002', 'Zz', 4)
			`)

			const ids = [
				indexIdOf('empty', 'video000001'),
				indexIdOf('empty', 'video000002'),
				indexIdOf('mixes', 'video000001'),
			]

			expect([ids.map((id) => id?.length), new Set(ids).size]).toEqual([[16, 16, 16], 3])
		})

		it('keeps an id through a move', () => {
			sqlite.run(`
				INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
				VALUES ('empty', 'video000010', 'b0', 5)
			`)

			const id = indexIdOf('empty', 'video000010')

			sqlite.run(
				"UPDATE playlist_videos SET rank = 'Zy' WHERE playlistId = 'empty' AND videoId = 'video000010'",
			)

			expect([id?.length, indexIdOf('empty', 'video000010')]).toEqual([16, id])
		})

		it('refuses a second entry with an id the playlist has', () => {
			const id = indexIdOf('mixes', 'video000001') ?? ''

			expect(() =>
				sqlite
					.query(
						`INSERT INTO playlist_videos (playlistId, videoId, rank, indexId, addedAt)
						VALUES ('mixes', 'video000003', 'Zx', ?, 5)`,
					)
					.run(id),
			).toThrow('UNIQUE constraint failed: playlist_videos.playlistId, playlist_videos.indexId')
		})
	})

	describe('table', () => {
		it('keeps every entry from before as it was, in its order', () => {
			expect(entries().filter((row) => row.playlistId !== 'empty')).toEqual(before)
		})

		it('stays WITHOUT ROWID, with indexId after rank', () => {
			const table = sqlite
				.query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE name = 'playlist_videos'")
				.get()

			const columns = sqlite
				.query<{ name: string; notnull: number }, []>("PRAGMA table_info('playlist_videos')")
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
					{ name: 'indexId', notnull: 1 },
					{ name: 'addedAt', notnull: 1 },
					{ name: 'progress', notnull: 0 },
				],
			])
		})

		it('has the rank index and the unique (playlistId, indexId) one', () => {
			expect(names('index')).toEqual(['playlist_videos_index_id', 'playlist_videos_rank'])
		})

		it('keeps every count, and all four triggers, which count a row added afterwards', () => {
			const counted = videoCountOf('empty')

			sqlite.run(`
				INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
				VALUES ('empty', 'video000020', 'c0', 6)
			`)

			expect([
				names('trigger'),
				videoCounts().filter((row) => row.id !== 'empty'),
				videoCountOf('empty'),
			]).toEqual([
				[
					'liked_videos_delete',
					'liked_videos_insert',
					'playlist_videos_delete',
					'playlist_videos_insert',
				],
				countsBefore.filter((row) => row.id !== 'empty'),
				counted + 1,
			])
		})

		it('leaves no foreign key broken', () => {
			expect(sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])
		})
	})
})
