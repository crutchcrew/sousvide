/**
 * `listPlaylistEntries` most recently added first, the Watch later and Liked previews of the library
 * overview: its order, ties included, and its query plan with and without `ANALYZE` statistics.
 */

import type { SQLQueryBindings, Statement } from 'bun:sqlite'
import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { channelFactory } from '#tests/factories/channel'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { moveVideo } from './library'
import { listPlaylistEntries, type PlaylistEntriesOptions } from './playlist-entries'

const { sqlite, db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const alice = userFactory.build({ id: aliceRow.id })

const watchLaterId = systemPlaylistId(alice.id, 'watch_later')

const T = Date.UTC(2026, 1, 1)

/* Three of the five share an add time; by rank they list c, a, e, by video id a, c, e. */
const TIES: [videoId: string, rank: string, addedAt: number][] = [
	['ccccccccccc', 'a0', T],
	['aaaaaaaaaaa', 'a1', T],
	['bbbbbbbbbbb', 'a2', T + 1],
	['eeeeeeeeeee', 'a3', T],
	['ddddddddddd', 'a4', T - 1],
]

/* Three adds share each time, and the ranks are shuffled against the times and the ids. */
const MANY = Array.from({ length: 60 }, (_, index) => ({
	videoId: `many${`${index}`.padStart(7, '0')}`,
	rank: `a${`${(index * 37) % 60}`.padStart(2, '0')}`,
	addedAt: Date.UTC(2026, 2, 1) + Math.floor(((index * 13) % 60) / 3),
}))

/** The order by time added, worked out here: newest first, then rank, then video id. */
const MANY_ORDER = MANY.toSorted(
	(a, b) =>
		b.addedAt - a.addedAt || a.rank.localeCompare(b.rank) || a.videoId.localeCompare(b.videoId),
).map((row) => row.videoId)

function recent(playlistId: string, options: PlaylistEntriesOptions = {}): string[] {
	return listPlaylistEntries(playlistId, { ...options, order: 'addedAt' }, db).entries.map(
		(entry) => entry.videoId,
	)
}

/*
 * Joined before the limit, SQLite sorted the whole playlist for a one-video preview once `ANALYZE`
 * had run: with the joins, the primary key looked cheaper than the ordered index.
 */
function expectIndexedPreview(detail: string): void {
	expect(detail).toContain('SEARCH playlist_videos USING INDEX playlist_videos_added_at')
	expect(detail).not.toMatch(/SCAN playlist_videos|TEMP B-TREE/u)
}

describe('listPlaylistEntries by time added', () => {
	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows, seeded in order.
			await playlistFactory.transient({ db }).create(row)
		}

		for (const id of ['aliceties', 'alicemany']) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Two rows.
			await playlistFactory.transient({ db }).create({ id, userId: alice.id, title: id })
		}

		for (const [videoId, rank, addedAt] of TIES) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Five rows.
			await videoFactory.transient({ db }).create({ id: videoId })

			// oxlint-disable-next-line eslint/no-await-in-loop -- Each entry after its video, which it references.
			await playlistVideoFactory
				.transient({ db })
				.create({ playlistId: 'aliceties', videoId, rank, addedAt: new Date(addedAt) })
		}

		for (const { videoId, rank, addedAt } of MANY) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Sixty rows.
			await videoFactory.transient({ db }).create({ id: videoId })

			// oxlint-disable-next-line eslint/no-await-in-loop -- Each entry after its video, which it references.
			await playlistVideoFactory
				.transient({ db })
				.create({ playlistId: 'alicemany', videoId, rank, addedAt: new Date(addedAt) })
		}
	})

	describe('with ties', () => {
		it('breaks a tie by rank', () => {
			expect(recent('aliceties')).toEqual([
				'bbbbbbbbbbb',
				'ccccccccccc',
				'aaaaaaaaaaa',
				'eeeeeeeeeee',
				'ddddddddddd',
			])
		})

		it('lists one entry for a limit of 1', () => {
			expect(recent('aliceties', { limit: 1 })).toEqual(['bbbbbbbbbbb'])
		})

		it('keeps the oldest add last after it is moved to the top by hand', () => {
			moveVideo(alice, { playlistId: 'aliceties', videoId: 'ddddddddddd', after: null }, db)
			moveVideo(alice, { playlistId: 'aliceties', videoId: 'eeeeeeeeeee', after: null }, db)

			expect([
				listPlaylistEntries('aliceties', {}, db).entries.map((entry) => entry.videoId),
				recent('aliceties'),
			]).toEqual([
				['eeeeeeeeeee', 'ddddddddddd', 'ccccccccccc', 'aaaaaaaaaaa', 'bbbbbbbbbbb'],
				['bbbbbbbbbbb', 'eeeeeeeeeee', 'ccccccccccc', 'aaaaaaaaaaa', 'ddddddddddd'],
			])
		})
	})

	describe('in a playlist of 60', () => {
		it.each([1, 20, 60])('lists the first %i as a full sort would', (limit) => {
			expect(recent('alicemany', { limit })).toEqual(MANY_ORDER.slice(0, limit))
		})

		it('skips an offset in the same order', () => {
			expect(recent('alicemany', { limit: 20, offset: 20 })).toEqual(MANY_ORDER.slice(20, 40))
		})
	})

	it('refuses a query, which only filters the playlist order', () => {
		expect(() => recent('alicemany', { query: 'many' })).toThrow('only filters the rank order')
	})

	describe('query plan', () => {
		/* The statements drizzle prepared, in order: the loader's is the last. */
		const statements: Pick<Statement, 'toString'>[] = []

		beforeEach(() => {
			const prepare = sqlite.query.bind(sqlite)

			spyOn(sqlite, 'query').mockImplementation(
				<Row, Params extends SQLQueryBindings | SQLQueryBindings[]>(text: string) => {
					const statement = prepare<Row, Params>(text)

					statements.push(statement)

					return statement
				},
			)
		})

		afterEach(() => {
			mock.restore()
		})

		/**
		 * The plan of a Watch later preview of `limit` entries. SQLite plans with the values bound,
		 * the limit included, so the plan is asked of the statement's text with them filled in.
		 */
		function previewPlan(limit: number): string {
			listPlaylistEntries(watchLaterId, { order: 'addedAt', limit, viewer: alice }, db)

			return sqlite
				.prepare<{ detail: string }, []>(
					`EXPLAIN QUERY PLAN ${statements.at(-1)?.toString() ?? ''}`,
				)
				.all()
				.map((row) => row.detail)
				.join('\n')
		}

		it.each([1, 20])('reads a preview of %i off the (playlistId, addedAt) index', (limit) => {
			expectIndexedPreview(previewPlan(limit))
		})

		describe('with statistics', () => {
			beforeAll(async () => {
				// The audit's case: every video on one channel, a long Watch later, then ANALYZE.
				const channel = await channelFactory.transient({ db }).create()

				sqlite.run(`
					WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1999)
					INSERT INTO videos (id, type, channelId)
					SELECT printf('wlst%07d', i), 'video', '${channel.id}' FROM n
				`)

				sqlite.run(`
					WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1999)
					INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
					SELECT '${watchLaterId}', printf('wlst%07d', i), printf('b%07d', 1999 - i),
						1700000000000 + i * 1000
					FROM n
				`)

				sqlite.run('ANALYZE')
			})

			it.each([1, 20])('keeps a preview of %i on the index', (limit) => {
				const detail = previewPlan(limit)

				invariant.log(`[plan] a Watch later preview of ${limit} after ANALYZE:\n${detail}`)
				expectIndexedPreview(detail)
			})

			it('lists the newest of the long playlist first', () => {
				expect(recent(watchLaterId, { limit: 3 })).toEqual([
					'wlst0001999',
					'wlst0001998',
					'wlst0001997',
				])
			})
		})
	})
})
