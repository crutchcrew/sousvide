/** The history writers the watch page shares with the commands: `recordWatch`, `saveProgress` and `markWatched`. */

import { afterAll, beforeAll, describe, expect, it, setSystemTime } from 'bun:test'

import { and, asc, eq } from 'drizzle-orm'

import { playlistVideosTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { rankAtTop } from '#/server/playlist-rank'
import { playlistFactory } from '#tests/factories/playlist'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { addToPlaylist, markWatched, recordWatch, saveProgress } from './library'

const { sqlite, db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const alice = userFactory.build({ id: aliceRow.id })

const forgetfulAlice = userFactory.build({
	id: alice.id,
	preferences: { ...alice.preferences, savePlayerPosition: false },
})

const historyId = systemPlaylistId(alice.id, 'history')

const watchLaterId = systemPlaylistId(alice.id, 'watch_later')

function ranked(playlistId: string) {
	return db
		.select({ videoId: playlistVideosTable.videoId, rank: playlistVideosTable.rank })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
}

function entry(videoId: string) {
	return db
		.select()
		.from(playlistVideosTable)
		.where(
			and(eq(playlistVideosTable.playlistId, historyId), eq(playlistVideosTable.videoId, videoId)),
		)
		.get()
}

/** Rows written on this connection so far: every insert, update and delete, triggers included. */
function totalChanges(): number {
	return sqlite.query<{ n: number }, []>('SELECT total_changes() AS n').get()?.n ?? 0
}

describe('library watch writers', () => {
	beforeAll(async () => {
		// One frozen millisecond for the whole file: order must come from the keys, not the clock.
		setSystemTime(new Date(Date.UTC(2026, 0, 1)))

		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows, seeded in order.
			await playlistFactory.transient({ db }).create(row)
		}

		for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Four rows.
			await videoFactory.transient({ db }).create({ id, duration: 600 })
		}

		await videoFactory.transient({ db }).create({ id: 'livestream1', type: 'livestream' })
	})

	afterAll(() => {
		setSystemTime()
	})

	describe('addToPlaylist', () => {
		it('puts two adds of the same millisecond in order, with distinct keys', () => {
			addToPlaylist(watchLaterId, 'aaaaaaaaaaa', db)
			addToPlaylist(watchLaterId, 'bbbbbbbbbbb', db)

			const rows = ranked(watchLaterId)

			expect([rows.map((row) => row.videoId), new Set(rows.map((row) => row.rank)).size]).toEqual([
				['bbbbbbbbbbb', 'aaaaaaaaaaa'],
				2,
			])
		})
	})

	describe('recordWatch', () => {
		it('puts two watches of the same millisecond in order, with distinct keys', () => {
			recordWatch(alice, 'aaaaaaaaaaa', db)
			recordWatch(alice, 'bbbbbbbbbbb', db)

			expect(ranked(historyId).map((row) => row.videoId)).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa'])
		})

		it('moves a repeat back to the top in the same millisecond', () => {
			recordWatch(alice, 'aaaaaaaaaaa', db)

			expect(ranked(historyId).map((row) => row.videoId)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb'])
		})

		it('keeps every key distinct and the top open after 2000 watches', () => {
			for (let watch = 0; watch < 2000; watch += 1) {
				recordWatch(alice, watch % 2 === 0 ? 'bbbbbbbbbbb' : 'aaaaaaaaaaa', db)
			}

			const rows = ranked(historyId)

			expect([
				rows.map((row) => row.videoId),
				rankAtTop(historyId, db) < (rows[0]?.rank ?? ''),
				Math.max(...rows.map((row) => row.rank.length)) <= 4,
			]).toEqual([['aaaaaaaaaaa', 'bbbbbbbbbbb'], true, true])
		})
	})

	describe('saveProgress', () => {
		it('creates the history entry at the top on the first heartbeat', () => {
			expect([
				saveProgress(alice, 'ccccccccccc', 30, db),
				ranked(historyId)[0]?.videoId,
				entry('ccccccccccc')?.progress,
			]).toEqual([true, 'ccccccccccc', 30])
		})

		it('writes one row on a later heartbeat, and leaves the rank and the watch time', () => {
			const before = entry('ccccccccccc')

			recordWatch(alice, 'aaaaaaaaaaa', db)

			const changes = totalChanges()
			const saved = saveProgress(alice, 'ccccccccccc', 45, db)

			const after = entry('ccccccccccc')

			expect([saved, totalChanges() - changes, after?.progress]).toEqual([true, 1, 45])
			expect(after?.progressAt).toEqual(new Date())
			expect([after?.rank, after?.addedAt]).toEqual([before?.rank, before?.addedAt])
		})

		it("caps the progress at the video's duration", () => {
			saveProgress(alice, 'ccccccccccc', 9999, db)

			expect(entry('ccccccccccc')?.progress).toBe(600)
		})

		it.each([
			['a live video', alice, 'livestream1'],
			['a video the server does not know', alice, 'zzzzzzzzzzz'],
			['a user who does not save positions', forgetfulAlice, 'ddddddddddd'],
		])('writes nothing for %s', (_, user, videoId) => {
			const changes = totalChanges()

			expect([saveProgress(user, videoId, 30, db), totalChanges() - changes]).toEqual([false, 0])
		})

		it('writes nothing for a live video that is already in history', () => {
			recordWatch(alice, 'livestream1', db)

			const changes = totalChanges()

			expect([
				saveProgress(alice, 'livestream1', 30, db),
				totalChanges() - changes,
				entry('livestream1')?.progress,
			]).toEqual([false, 0, null])
		})
	})

	describe('markWatched', () => {
		it('moves the entry to the top with the duration as its progress', () => {
			expect([
				markWatched(alice, 'ccccccccccc', db),
				ranked(historyId)[0]?.videoId,
				entry('ccccccccccc')?.progress,
			]).toEqual([true, 'ccccccccccc', 600])
			expect(entry('ccccccccccc')?.progressAt).toEqual(new Date())
		})

		it('creates the entry at the top for a video that is not in history', () => {
			expect([markWatched(alice, 'ddddddddddd', db), ranked(historyId)[0]?.videoId]).toEqual([
				true,
				'ddddddddddd',
			])
		})

		it('writes nothing for a video the server does not know', () => {
			expect(markWatched(alice, 'zzzzzzzzzzz', db)).toBe(false)
		})
	})
})
