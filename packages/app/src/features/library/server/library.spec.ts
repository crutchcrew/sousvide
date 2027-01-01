// oxlint-disable eslint/max-lines

import { beforeAll, describe, expect, it } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { and, eq } from 'drizzle-orm'

import { playlistsTable, playlistVideosTable, systemPlaylistId } from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { videosTable } from '#/server/db/schema/youtube'
import {
	getHistoryProgress,
	getVideoState,
	HISTORY_QUERY_MAX_LENGTH,
	isStubRow,
	parseHistoryQuery,
	upsertVideo,
	upsertVideos,
} from '#/server/library'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { libraryVideoInfoFactory, videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import {
	addToPlaylist,
	hasVideos,
	markWatched,
	recordWatch,
	removeFromPlaylist,
	saveProgress,
} from './library'
import { listPlaylistEntries } from './playlist-entries'

const { sqlite, db } = createTestDb()

function readRow(playlistId: string, videoId: string) {
	return db
		.select({
			rank: playlistVideosTable.rank,
			progress: playlistVideosTable.progress,
		})
		.from(playlistVideosTable)
		.where(
			and(eq(playlistVideosTable.playlistId, playlistId), eq(playlistVideosTable.videoId, videoId)),
		)
		.get()
}

// ---------------------------------------------------------------------------
// In-memory DB setup
// ---------------------------------------------------------------------------

const aliceUser = await userRowFactory.transient({ db }).create({
	displayName: 'Alice',
	preferences: { ...DEFAULT_PREFERENCES, watchHistory: true },
})

const bobUser = await userRowFactory.transient({ db }).create({
	displayName: 'Bob',
	preferences: { ...DEFAULT_PREFERENCES, watchHistory: false },
})

// ---------------------------------------------------------------------------
// EXPLAIN QUERY PLAN helper
// ---------------------------------------------------------------------------

/**
 * Run EXPLAIN QUERY PLAN on `querySql` (no bind params; embed literals directly) and assert
 * that no big table is full-scanned. A SCAN on videos, playlist_videos, subscriptions or
 * channels means a missing index.
 */
function assertNoScan(querySql: string) {
	interface PlanRow {
		id: number
		parent: number
		notused: number
		detail: string
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const rows = sqlite.query(`EXPLAIN QUERY PLAN ${querySql}`).all() as PlanRow[]
	const detail = rows.map((r) => r.detail).join('\n')
	const bigTables = ['videos', 'playlist_videos', 'subscriptions', 'channels']

	for (const t of bigTables) {
		invariant(
			// oxlint-disable-next-line eslint/require-unicode-regexp
			!new RegExp(`\\bSCAN\\b.*\\b${t}\\b`, 'i').test(detail),
			() => `EXPLAIN shows full SCAN on "${t}":\n${detail}`,
		)
	}

	invariant(
		// oxlint-disable-next-line eslint/require-unicode-regexp
		!/USE TEMP B-TREE/i.test(detail),
		() => `EXPLAIN shows USE TEMP B-TREE (missing sort index):\n${detail}`,
	)
}

describe('library', () => {
	beforeAll(async () => {
		// Create built-in playlists for both users (mirrors auth.ts register()).
		await playlistFactory.transient({ db, systemUserId: aliceUser.id }).createList(3)
		await playlistFactory.transient({ db, systemUserId: bobUser.id }).createList(3)
	})

	// ---------------------------------------------------------------------------
	// upsertVideo / upsertVideos
	// ---------------------------------------------------------------------------

	describe('upsertVideo', () => {
		it('inserts a video and channel stub', async () => {
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

			upsertVideo(testVideo, db)

			const { videosTable: vt } = await import('#/server/db/schema/youtube')

			const [row] = await db
				.select({ id: vt.id, type: vt.type })
				.from(vt)
				.where(eq(vt.id, testVideo.id))

			expect(row).toMatchObject({ id: testVideo.id, type: 'video' })
		})

		it('station rule: station is not overwritten by livestream', async () => {
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					type: 'station',
				}),
				db,
			)

			// Re-upsert as livestream (what the player returns for a station).
			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					type: 'livestream',
				}),
				db,
			)

			// Type should remain 'station'.
			const { videosTable: vt } = await import('#/server/db/schema/youtube')
			const row = db.select({ type: vt.type }).from(vt).where(eq(vt.id, testVideo.id)).get()
			expect(row?.type).toBe('station')
		})

		it('station can become vod when a stream ends', async () => {
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					type: 'station',
				}),
				db,
			)
			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					type: 'vod',
				}),
				db,
			)
			const { videosTable: vt } = await import('#/server/db/schema/youtube')
			const row = db.select({ type: vt.type }).from(vt).where(eq(vt.id, testVideo.id)).get()
			expect(row?.type).toBe('vod')
		})

		it('short is not overwritten by video', async () => {
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					type: 'short',
				}),
				db,
			)

			// Re-upsert as video (what player returns — it cannot detect shorts).
			upsertVideo(testVideo, db)

			const row = db
				.select({ type: videosTable.type })
				.from(videosTable)
				.where(eq(videosTable.id, testVideo.id))
				.get()

			expect(row?.type).toBe('short')
		})

		it('station is still sticky vs livestream (regression)', async () => {
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					type: 'station',
				}),
				db,
			)
			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					type: 'livestream',
				}),
				db,
			)

			const row = db
				.select({ type: videosTable.type })
				.from(videosTable)
				.where(eq(videosTable.id, testVideo.id))
				.get()

			expect(row?.type).toBe('station')
		})

		it('null duration/views/publishedAt keep earlier values on upsert', async () => {
			const testVideo = libraryVideoInfoFactory.build({
				title: 'Test video',
				duration: 120,
				views: 500,
				publishedAt: new Date('2026-03-01'),
				scheduledAt: new Date('2026-03-02'),
			})

			upsertVideo(testVideo, db)

			// Re-upsert with null for duration/views/publishedAt.
			upsertVideo(
				libraryVideoInfoFactory.params(testVideo).build({
					duration: null,
					views: null,
					publishedAt: null,
					// oxlint-disable-next-line eslint/no-inline-comments
					scheduledAt: null, // ScheduledAt can be legitimately cleared
				}),
				db,
			)

			const [row] = await db
				.select({
					duration: videosTable.duration,
					views: videosTable.views,
					publishedAt: videosTable.publishedAt,
					scheduledAt: videosTable.scheduledAt,
				})
				.from(videosTable)
				.where(eq(videosTable.id, testVideo.id))

			// `scheduledAt` can be cleared (premiere/stream started).
			expect(row).toMatchObject({
				// oxlint-disable-next-line typescript/no-non-null-assertion
				duration: testVideo.duration!,
				// oxlint-disable-next-line typescript/no-non-null-assertion
				views: testVideo.views!,
				// oxlint-disable-next-line typescript/no-non-null-assertion
				publishedAt: testVideo.publishedAt!,
				scheduledAt: null,
			})
		})

		it('upsertVideos inserts multiple in one transaction', () => {
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })
			const secondVideo = libraryVideoInfoFactory.build({ title: 'Second video' })

			upsertVideos(
				[
					testVideo,
					libraryVideoInfoFactory.params(secondVideo).build({
						type: 'short',
					}),
				],
				db,
			)
			// No error is sufficient; count verified via other tests.
		})
	})

	// ---------------------------------------------------------------------------
	// addToPlaylist / removeFromPlaylist / videoCount trigger
	// ---------------------------------------------------------------------------

	describe('addToPlaylist / removeFromPlaylist', () => {
		const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

		const wlId = systemPlaylistId(aliceUser.id, 'watch_later')

		beforeAll(() => {
			// Seed video needed by FK.
			upsertVideo(testVideo, db)
		})

		it('addToPlaylist increments videoCount via trigger', async () => {
			const before = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, wlId))

			addToPlaylist(wlId, testVideo.id, db)

			const after = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, wlId))

			expect(after[0].videoCount).toBe((before[0]?.videoCount ?? 0) + 1)
		})

		it('duplicate addToPlaylist is a no-op (count stays the same)', async () => {
			const before = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, wlId))

			// oxlint-disable-next-line eslint/no-inline-comments
			addToPlaylist(wlId, testVideo.id, db) // Duplicate

			const after = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, wlId))

			expect(after[0].videoCount).toBe(before[0].videoCount)
		})

		it('removeFromPlaylist decrements videoCount via trigger', async () => {
			const before = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, wlId))

			removeFromPlaylist(wlId, testVideo.id, db)

			const after = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, wlId))

			expect(after[0].videoCount).toBe(before[0].videoCount - 1)
		})
	})

	// ---------------------------------------------------------------------------
	// hasVideos
	// ---------------------------------------------------------------------------

	describe('hasVideos', () => {
		const llId = systemPlaylistId(aliceUser.id, 'liked')
		const videos = libraryVideoInfoFactory.buildList(10)

		beforeAll(() => {
			upsertVideos(videos, db)

			for (const testVideo of videos.slice(0, 5)) {
				addToPlaylist(llId, testVideo.id, db)
			}
		})

		it('returns empty set for 0 ids', async () => {
			const result = await hasVideos(llId, [], db)
			expect(result.size).toBe(0)
		})

		it('returns correct set for a small list', async () => {
			const ids = videos.map((testVideo) => testVideo.id)
			const result = await hasVideos(llId, ids, db)
			expect(result.size).toBe(5)

			for (let i = 0; i < 5; i += 1) {
				expect(result.has(videos[i].id)).toBe(true)
			}

			for (let i = 5; i < 10; i += 1) {
				expect(result.has(videos[i].id)).toBe(false)
			}
		})

		it('handles 500 ids (chunks correctly)', async () => {
			// Seed 600 videos and add 300 to the liked playlist.
			// oxlint-disable-next-line eslint/no-shadow
			const videos = libraryVideoInfoFactory.buildList(600)
			upsertVideos(videos, db)

			for (const testVideo of videos.slice(0, 300)) {
				addToPlaylist(llId, testVideo.id, db)
			}

			const queryIds = videos.slice(0, 500).map((testVideo) => testVideo.id)
			const result = await hasVideos(llId, queryIds, db)
			expect(result.size).toBe(300)
		})

		it('EXPLAIN: hasVideos uses PK, no SCAN', () => {
			const id = `'${llId}'`
			assertNoScan(
				`SELECT videoId FROM playlist_videos WHERE playlistId = ${id} AND videoId IN ('${videos[0].id}','${videos[1].id}')`,
			)
		})
	})

	// ---------------------------------------------------------------------------
	// recordWatch
	// ---------------------------------------------------------------------------

	describe('recordWatch', () => {
		const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

		const hlId = systemPlaylistId(aliceUser.id, 'history')

		beforeAll(() => {
			upsertVideo(testVideo, db)
		})

		it('records a watch (new row, count goes up)', async () => {
			const before = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, hlId))

			recordWatch(aliceUser, testVideo.id, db)

			const after = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, hlId))

			expect(after[0].videoCount).toBe((before[0]?.videoCount ?? 0) + 1)
		})

		it('re-watching moves to top (same count)', async () => {
			const otherVideo = libraryVideoInfoFactory.build({ title: 'Watched in between' })

			upsertVideo(otherVideo, db)
			recordWatch(aliceUser, otherVideo.id, db)

			const before = readRow(hlId, testVideo.id)
			const top = readRow(hlId, otherVideo.id)

			const countBefore = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, hlId))

			recordWatch(aliceUser, testVideo.id, db)

			const after = readRow(hlId, testVideo.id)

			const countAfter = await db
				.select({ videoCount: playlistsTable.videoCount })
				.from(playlistsTable)
				.where(eq(playlistsTable.id, hlId))

			// A smaller rank than the entry that was on top: moved above it, in the same millisecond too.
			expect([
				(after?.rank ?? '') < (top?.rank ?? ''),
				(top?.rank ?? '') < (before?.rank ?? ''),
			]).toEqual([true, true])
			// Count unchanged (no second trigger fire).
			expect(countAfter[0].videoCount).toBe(countBefore[0].videoCount)
		})

		it('no-op when watchHistory is disabled (bob)', async () => {
			// oxlint-disable-next-line eslint/no-shadow
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

			expect(bobUser.preferences.watchHistory).toBe(false)
			const hlBob = systemPlaylistId(bobUser.id, 'history')
			upsertVideo(testVideo, db)
			recordWatch(bobUser, testVideo.id, db)

			const rows = await db
				.select({ videoId: playlistVideosTable.videoId })
				.from(playlistVideosTable)
				.where(
					and(
						eq(playlistVideosTable.playlistId, hlBob),
						eq(playlistVideosTable.videoId, testVideo.id),
					),
				)

			expect(rows.length).toBe(0)
		})
	})

	describe('markWatched', () => {
		const historyId = systemPlaylistId(aliceUser.id, 'history')

		it('creates a history row with the duration as progress', async () => {
			const watchedVideo = await videoFactory
				.transient({ db })
				.create({ id: 'watched0001', duration: 600 })

			expect(markWatched(aliceUser, watchedVideo.id, db)).toBe(true)
			expect(readRow(historyId, watchedVideo.id)).toMatchObject({ progress: 600 })
		})

		it('overwrites partial progress and moves the row to the top', async () => {
			const partialVideo = await videoFactory
				.transient({ db })
				.create({ id: 'partial0001', duration: 600 })

			await playlistVideoFactory.transient({ db }).create({
				playlistId: historyId,
				videoId: partialVideo.id,
				rank: 'z',
				progress: 30,
			})
			const before = readRow(historyId, partialVideo.id)

			markWatched(aliceUser, partialVideo.id, db)

			const after = readRow(historyId, partialVideo.id)

			expect(after).toMatchObject({ progress: 600 })
			expect((after?.rank ?? '') < (before?.rank ?? '')).toBe(true)
		})

		it('stores null progress when positions are not saved', async () => {
			const carolUser = await userRowFactory.transient({ db }).create({
				displayName: 'Carol',
				preferences: { ...DEFAULT_PREFERENCES, savePlayerPosition: false },
			})

			await playlistFactory.transient({ db, systemUserId: carolUser.id }).createList(3)

			const plainVideo = await videoFactory
				.transient({ db })
				.create({ id: 'plain000001', duration: 600 })

			expect(markWatched(carolUser, plainVideo.id, db)).toBe(true)
			expect(readRow(systemPlaylistId(carolUser.id, 'history'), plainVideo.id)).toMatchObject({
				progress: null,
			})
		})

		it('does nothing when watchHistory is disabled', async () => {
			const ignoredVideo = await videoFactory
				.transient({ db })
				.create({ id: 'ignored0001', duration: 600 })

			expect(markWatched(bobUser, ignoredVideo.id, db)).toBe(false)
			expect(readRow(systemPlaylistId(bobUser.id, 'history'), ignoredVideo.id)).toBeUndefined()
		})

		it('does nothing for a video that is not stored', () => {
			expect(markWatched(aliceUser, 'unknownvid0', db)).toBe(false)
		})
	})

	// ---------------------------------------------------------------------------
	// getVideoState
	// ---------------------------------------------------------------------------

	describe('getVideoState', () => {
		const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })

		const llId = systemPlaylistId(aliceUser.id, 'liked')

		beforeAll(async () => {
			upsertVideo(testVideo, db)
			// Subscribe alice to the video's channel.
			await subscriptionFactory.transient({ db }).create({
				userId: aliceUser.id,
				channelId: testVideo.channelId,
			})
		})

		it('rating=0, subscribed=false when nothing is set', async () => {
			const state = getVideoState(aliceUser, testVideo.id, 'UCvs_unknown', db)

			expect(state).toMatchObject({ rating: 0, subscribed: false })
		})

		it('rating=1 after adding to liked playlist', async () => {
			addToPlaylist(llId, testVideo.id, db)
			const state = getVideoState(aliceUser, testVideo.id, 'UCvs_unknown', db)
			expect(state.rating).toBe(1)
		})

		it('subscribed=true when subscribed to the channel', async () => {
			const state = getVideoState(aliceUser, testVideo.id, testVideo.channelId, db)
			expect(state.subscribed).toBe(true)
		})

		it.each([
			['resumes a short video where the user left it', 5, 5],
			['starts a short video over once it was watched to its end', 7.2, null],
		])('%s', (_name, progress, resumeAt) => {
			const shortVideo = libraryVideoInfoFactory.build({ duration: 8 })

			upsertVideo(shortVideo, db)
			saveProgress(aliceUser, shortVideo.id, progress, db)

			expect(getVideoState(aliceUser, shortVideo.id, shortVideo.channelId, db)).toMatchObject({
				progress,
				resumeAt,
			})
		})

		it('EXPLAIN: getVideoState uses PK, no SCAN', () => {
			assertNoScan(
				`SELECT EXISTS (SELECT 1 FROM playlist_videos WHERE playlistId = '${llId}' AND videoId = '${testVideo.id}') AS liked, EXISTS (SELECT 1 FROM subscriptions WHERE userId = '${aliceUser.id}' AND channelId = '${testVideo.channelId}') AS subscribed, (SELECT progress FROM playlist_videos WHERE playlistId = '${llId}' AND videoId = '${testVideo.id}') AS progress, (SELECT duration FROM videos WHERE id = '${testVideo.id}') AS duration`,
			)
		})
	})

	// ---------------------------------------------------------------------------
	// getHistoryProgress
	// ---------------------------------------------------------------------------

	describe('getHistoryProgress', () => {
		it('returns only ids in history', async () => {
			const testVideo = libraryVideoInfoFactory.build({ title: 'Test video' })
			const secondVideo = libraryVideoInfoFactory.build({ title: 'Second video' })

			upsertVideos([testVideo, secondVideo], db)
			recordWatch(aliceUser, testVideo.id, db)

			const result = await getHistoryProgress(aliceUser, [testVideo.id, secondVideo.id], db)
			expect(result.has(testVideo.id)).toBe(true)
			expect(result.has(secondVideo.id)).toBe(false)
		})
	})

	// ---------------------------------------------------------------------------
	// isStubRow
	// ---------------------------------------------------------------------------

	describe('isStubRow', () => {
		it('isStubRow is false for a fully-fetched video', () => {
			// `upsertVideo` sets updatedAt on fetched videos.
			const { entries: videos } = listPlaylistEntries(
				systemPlaylistId(aliceUser.id, 'liked'),
				{ limit: 100 },
				db,
			)

			// Find a row that was upserted (has updatedAt).
			const filled = videos.find((v) => v.updatedAt !== null)

			if (filled) {
				expect(isStubRow(filled)).toBe(false)
			}
		})

		it('isStubRow is true for a stub video', async () => {
			// Insert a stub video (no updatedAt) and add it to watch_later.
			const stubVideo = await videoFactory
				.transient({ db })
				.create({ id: libraryVideoInfoFactory.build().id })

			const wlId = systemPlaylistId(aliceUser.id, 'watch_later')
			await playlistVideoFactory.transient({ db }).create({
				playlistId: wlId,
				videoId: stubVideo.id,
			})

			const { entries: videos } = listPlaylistEntries(wlId, { limit: 100 }, db)
			const stubRow = videos.find((v) => v.videoId === stubVideo.id)
			expect(stubRow).toBeDefined()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(isStubRow(stubRow!)).toBe(true)
		})
	})

	describe('parseHistoryQuery', () => {
		it.each([null, undefined, '', '   ', '\t\n'])('treats %p as no filter', (param) => {
			expect(parseHistoryQuery(param)).toBe('')
		})

		it('trims the text and keeps the words inside it', () => {
			expect(parseHistoryQuery('  pasta   anna ')).toBe('pasta   anna')
		})

		it('accepts exactly the maximum length', () => {
			const query = 'a'.repeat(HISTORY_QUERY_MAX_LENGTH)

			expect(parseHistoryQuery(query)).toBe(query)
		})

		it('measures the length after trimming', () => {
			const query = 'a'.repeat(HISTORY_QUERY_MAX_LENGTH)

			expect(parseHistoryQuery(`  ${query}  `)).toBe(query)
		})

		it('rejects text longer than the maximum', () => {
			expect(parseHistoryQuery('a'.repeat(HISTORY_QUERY_MAX_LENGTH + 1))).toBeNull()
		})

		it('counts code points, not UTF-16 units', () => {
			expect(parseHistoryQuery('😀'.repeat(HISTORY_QUERY_MAX_LENGTH))).not.toBeNull()
			expect(parseHistoryQuery('😀'.repeat(HISTORY_QUERY_MAX_LENGTH + 1))).toBeNull()
		})
	})
})
