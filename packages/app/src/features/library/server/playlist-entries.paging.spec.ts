/** Paging, order and query plans of `listPlaylistEntries`; `playlist-entries.spec.ts` covers the fields. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'

import { cursorKind, encodeCursor } from '#/server/cursor'
import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { rerankByAddedAt } from '#/server/playlist-rank'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { refusal } from '#tests/helpers/refusal'
import { createTestDb } from '#tests/setup/db'

import { listPlaylistEntries, type PlaylistEntriesOptions } from './playlist-entries'

const { sqlite, db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const alice = userFactory.build({ id: aliceRow.id })

const historyId = systemPlaylistId(alice.id, 'history')

const watchLaterId = systemPlaylistId(alice.id, 'watch_later')

const commentsCursor = encodeCursor(cursorKind('comments', type({ rank: 'string' })), {
	rank: 'a1',
})

const otherPlaylistCursor = encodeCursor(
	cursorKind(`playlist-entries:${watchLaterId}`, type({ rank: 'string' })),
	{ rank: 'a1' },
)

const rankless = encodeCursor(cursorKind('playlist-entries:alicemixes', type({})), {})

/** Top to bottom: the ranks ascend with the letter. */
const VIDEO_IDS = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee']

function page(options: PlaylistEntriesOptions) {
	const { entries, nextCursor } = listPlaylistEntries('alicemixes', options, db)

	return { videoIds: entries.map((entry) => entry.videoId), nextCursor }
}

describe('listPlaylistEntries paging', () => {
	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows, seeded in order.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory
			.transient({ db })
			.create({ id: 'alicemixes', userId: alice.id, title: 'Mixes' })

		// Added newest first, so the order by `addedAt` is the reverse of the playlist order.
		for (const [index, id] of VIDEO_IDS.entries()) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Five rows.
			await videoFactory.transient({ db }).create({ id })

			// oxlint-disable-next-line eslint/no-await-in-loop
			await playlistVideoFactory.transient({ db }).create({
				playlistId: 'alicemixes',
				videoId: id,
				rank: `a${index}`,
				addedAt: new Date(Date.UTC(2026, 0, 1) + index),
			})
		}
	})

	describe('in playlist order', () => {
		it('lists the smallest rank first', () => {
			expect(page({})).toEqual({ videoIds: VIDEO_IDS, nextCursor: null })
		})

		it('pages through the playlist with nextCursor, which is null on the last page', () => {
			const first = page({ limit: 2 })
			const second = page({ limit: 2, cursor: first.nextCursor ?? undefined })
			const third = page({ limit: 2, cursor: second.nextCursor ?? undefined })

			expect([first.videoIds, second.videoIds, third.videoIds, third.nextCursor]).toEqual([
				['aaaaaaaaaaa', 'bbbbbbbbbbb'],
				['ccccccccccc', 'ddddddddddd'],
				['eeeeeeeeeee'],
				null,
			])
		})

		it('answers null, not a cursor, when the page ends exactly at the last entry', () => {
			expect(page({ limit: 5 }).nextCursor).toBeNull()
		})

		it('lists nothing for a limit of 0', () => {
			expect(page({ limit: 0 })).toEqual({ videoIds: [], nextCursor: null })
		})

		it('skips an offset of entries, as an Invidious page does', () => {
			expect(page({ offset: 3, limit: 5 }).videoIds).toEqual(['ddddddddddd', 'eeeeeeeeeee'])
		})

		it.each([
			['text that is not a cursor', 'abc'],
			['a number, the cursor of the old API', '1700000000000'],
			["another list's cursor", commentsCursor],
			["another playlist's cursor", otherPlaylistCursor],
			['a cursor without a rank', rankless],
		])('answers 400 INVALID_CURSOR for %s', (_, cursor) => {
			expect(
				refusal(() => {
					page({ cursor })
				}),
			).toEqual({ status: 400, code: 'INVALID_CURSOR' })
		})
	})

	describe('by time added', () => {
		it('lists the most recently added first, whatever the rank', () => {
			expect(page({ order: 'addedAt' }).videoIds).toEqual(VIDEO_IDS.toReversed())
		})

		it('limits the page and has no cursor', () => {
			expect(page({ order: 'addedAt', limit: 2 })).toEqual({
				videoIds: ['eeeeeeeeeee', 'ddddddddddd'],
				nextCursor: null,
			})
		})

		it('refuses a cursor, which only pages the playlist order', () => {
			const { nextCursor } = page({ limit: 2 })

			expect(() => page({ order: 'addedAt', cursor: nextCursor ?? undefined })).toThrow(
				'only pages the rank order',
			)
		})
	})

	describe('query plan', () => {
		/* The statements drizzle prepared, in order: the loader's is the last. */
		const statements: string[] = []

		beforeEach(() => {
			const prepare = sqlite.query.bind(sqlite)

			spyOn(sqlite, 'query').mockImplementation((statement) => {
				statements.push(statement)

				return prepare(statement)
			})
		})

		afterEach(() => {
			mock.restore()
		})

		/** The plan SQLite reports for the statement the loader ran last. */
		function plan(): string {
			const statement = statements.at(-1) ?? ''
			const placeholders = Array.from(statement.match(/\?/gu) ?? [], () => '')

			return sqlite
				.prepare<{ detail: string }, string[]>(`EXPLAIN QUERY PLAN ${statement}`)
				.all(...placeholders)
				.map((row) => row.detail)
				.join('\n')
		}

		it.each([
			['HL', historyId, undefined],
			['WL', watchLaterId, alice],
			['a custom playlist', 'alicemixes', alice],
		])(
			'reads a page of %s through the (playlistId, rank) index, without a sort',
			(_, id, viewer) => {
				listPlaylistEntries(id, { viewer }, db)

				const first = plan()

				const cursor = encodeCursor(
					cursorKind(`playlist-entries:${id}`, type({ rank: 'string' })),
					{ rank: 'a1' },
				)

				listPlaylistEntries(id, { viewer, cursor }, db)

				const next = plan()

				invariant.log(`[plan] a page of ${id}:\n${first}\n[plan] its next page:\n${next}`)

				for (const detail of [first, next]) {
					expect(detail).toContain('SEARCH playlist_videos USING INDEX playlist_videos_rank')
					expect(detail).not.toMatch(/\bSCAN\b|TEMP B-TREE/u)
				}
			},
		)

		it('sorts only the one playlist for the order by time added', () => {
			listPlaylistEntries(watchLaterId, { order: 'addedAt', limit: 10, viewer: alice }, db)

			const detail = plan()

			expect(detail).toMatch(/SEARCH playlist_videos USING (?:PRIMARY KEY|INDEX)/u)
			expect(detail).not.toMatch(/\bSCAN\b/u)
		})
	})

	describe('with 100,000 history entries', () => {
		const TOTAL = 100_000

		beforeAll(() => {
			// Watched a second apart, in id order; every row starts with one rank and is ranked by time.
			sqlite.run(`
				WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${TOTAL - 1})
				INSERT INTO videos (id, type) SELECT printf('perf%07d', i), 'video' FROM n
			`)

			sqlite.run(`
				WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${TOTAL - 1})
				INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt)
				SELECT '${historyId}', printf('perf%07d', i), 'a0', 1700000000000 + i * 1000 FROM n
			`)
		})

		it('re-ranks the whole history by watch time in one statement', () => {
			const start = performance.now()

			rerankByAddedAt(historyId, db)

			invariant.log(
				`[perf] re-rank of ${TOTAL} history rows: ${(performance.now() - start).toFixed(0)}ms`,
			)

			expect(listPlaylistEntries(historyId, { limit: 3 }, db).entries).toMatchObject([
				{ videoId: 'perf0099999', rank: 'd0001' },
				{ videoId: 'perf0099998', rank: 'd0002' },
				{ videoId: 'perf0099997', rank: 'd0003' },
			])
		})

		it('fetches the first page in under 50 ms', () => {
			const start = performance.now()
			const { entries } = listPlaylistEntries(historyId, { limit: 50 }, db)
			const elapsed = performance.now() - start

			invariant.log(`[perf] 100k history first page: ${elapsed.toFixed(2)}ms`)
			expect([entries.length, elapsed < 50]).toEqual([50, true])
		})

		it('keeps the next page stable when a watch lands on top between pages', async () => {
			const first = listPlaylistEntries(historyId, { limit: 50 }, db)
			const newVideo = await videoFactory.transient({ db }).create({ id: 'perfnewest1' })

			await playlistVideoFactory
				.transient({ db })
				.create({ playlistId: historyId, videoId: newVideo.id, rank: 'd0000' })

			const second = listPlaylistEntries(
				historyId,
				{ limit: 50, cursor: first.nextCursor ?? undefined },
				db,
			)

			expect(second.entries.map((entry) => entry.videoId)).toEqual(
				Array.from({ length: 50 }, (_, index) => `perf${String(99_949 - index).padStart(7, '0')}`),
			)
		})
	})
})
