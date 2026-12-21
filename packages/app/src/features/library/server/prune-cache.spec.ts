import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { chunks, SQLITE_VAR_LIMIT } from '#/server/db/chunks'
import {
	commentListItemsTable,
	commentListsTable,
	commentsTable,
} from '#/server/db/schema/comments'
import { feedEventsTable, feedFeedbackTable, hiddenVideosTable } from '#/server/db/schema/feed'
import { playlistVideosTable, videoRatingsTable } from '#/server/db/schema/library'
import { channelsTable, videoDetailsTable, videosTable } from '#/server/db/schema/youtube'
import { channelFactory } from '#tests/factories/channel'
import {
	commentListItemRowFactory,
	commentListRowFactory,
	commentRowFactory,
} from '#tests/factories/comment-rows'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb, type TestDb } from '#tests/setup/db'

import { pruneCache } from './prune-cache'

const now = new Date('2026-06-30T12:00:00Z')

const DAY = 24 * 60 * 60_000

/** Unsubscribed and last refreshed 40 days ago: past the 30-day idle cutoff. */
async function idleChannel(db: TestDb) {
	const old = new Date(now.getTime() - 40 * DAY)

	return channelFactory.transient({ db }).create({ refreshedAt: old, createdAt: old })
}

/** Inserts `count` videos of the channel, each with a fresh `video_details` row; returns their ids. */
function seedVideos(db: TestDb, channelId: string, count: number): string[] {
	const videos = videoFactory.buildList(count, { channelId })

	for (const batch of chunks(videos, 100)) {
		db.insert(videosTable).values(batch).run()
		db.insert(videoDetailsTable)
			.values(batch.map((video) => ({ videoId: video.id, fetchedAt: now })))
			.run()
	}

	return videos.map((video) => video.id)
}

function channelVideoIds(db: TestDb, channelId: string): string[] {
	return db
		.select({ id: videosTable.id })
		.from(videosTable)
		.where(eq(videosTable.channelId, channelId))
		.all()
		.map((row) => row.id)
		.toSorted()
}

function feedEvent(userId: string, videoId: string, channelId: string) {
	return { userId, videoId, channelId, source: 'recommendation' as const, position: 0 }
}

describe('pruneCache', () => {
	describe('comments', () => {
		it('drops lists older than 14 days with their items and keeps recent ones', async () => {
			const { db } = createTestDb()
			const oldVideo = await videoFactory.transient({ db }).create()
			const newVideo = await videoFactory.transient({ db }).create()
			const oldComment = await commentRowFactory.transient({ db }).create({ videoId: oldVideo.id })
			const newComment = await commentRowFactory.transient({ db }).create({ videoId: newVideo.id })

			await commentListRowFactory
				.transient({ db })
				.create({ videoId: oldVideo.id, fetchedAt: new Date(now.getTime() - 15 * DAY) })
			await commentListRowFactory
				.transient({ db })
				.create({ videoId: newVideo.id, fetchedAt: new Date(now.getTime() - 13 * DAY) })
			await commentListItemRowFactory
				.transient({ db })
				.create({ videoId: oldVideo.id, commentId: oldComment.id })
			await commentListItemRowFactory
				.transient({ db })
				.create({ videoId: newVideo.id, commentId: newComment.id })

			const result = await pruneCache({ db, now })

			expect(result).toMatchObject({ commentLists: 1, comments: 1 })
			expect(db.select().from(commentListsTable).all()).toMatchObject([{ videoId: newVideo.id }])
			expect(db.select().from(commentListItemsTable).all()).toMatchObject([
				{ commentId: newComment.id },
			])
			expect(db.select().from(commentsTable).all()).toMatchObject([{ id: newComment.id }])
		})

		it('keeps a comment that a fresh list still references', async () => {
			const { db } = createTestDb()

			const sharedVideo = await videoFactory.transient({ db }).create()

			const sharedComment = await commentRowFactory
				.transient({ db })
				.create({ videoId: sharedVideo.id })

			await commentListRowFactory.transient({ db }).create({
				videoId: sharedVideo.id,
				list: 'top',
				fetchedAt: new Date(now.getTime() - 20 * DAY),
			})
			await commentListRowFactory
				.transient({ db })
				.create({ videoId: sharedVideo.id, list: 'new', fetchedAt: now })

			for (const list of ['top', 'new']) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await commentListItemRowFactory
					.transient({ db })
					.create({ videoId: sharedVideo.id, list, position: 0, commentId: sharedComment.id })
			}

			const result = await pruneCache({ db, now })

			expect(result).toMatchObject({ commentLists: 1, comments: 0 })
			expect(db.select().from(commentsTable).all()).toMatchObject([{ id: sharedComment.id }])
		})

		it('drops a comment that no list ever referenced', async () => {
			const { db } = createTestDb()
			const strayVideo = await videoFactory.transient({ db }).create()

			await commentRowFactory.transient({ db }).create({ videoId: strayVideo.id })

			const result = await pruneCache({ db, now })

			expect(result).toMatchObject({ commentLists: 0, comments: 1 })
		})
	})

	describe('channels', () => {
		it('keeps every video user data points at and deletes the rest of an idle channel', async () => {
			const { db } = createTestDb()
			const user = await userRowFactory.transient({ db }).create()
			const playlist = await playlistFactory.transient({ db }).create({ userId: user.id })
			const channel = await idleChannel(db)

			const [onPlaylist, inFeedEvent, withFeedback, hidden, liked, unrated, unreferenced] =
				seedVideos(db, channel.id, 7)

			await playlistVideoFactory
				.transient({ db })
				.create({ playlistId: playlist.id, videoId: onPlaylist })
			// Another channel id on the event, so only the video guard (not the channel's) can keep it.
			db.insert(feedEventsTable)
				.values(feedEvent(user.id, inFeedEvent, 'UCelsewhere0000000000000'))
				.run()
			db.insert(feedFeedbackTable)
				.values({ userId: user.id, kind: 'video', targetId: withFeedback })
				.run()
			db.insert(hiddenVideosTable).values({ userId: user.id, videoId: hidden }).run()
			db.insert(videoRatingsTable)
				.values([
					{ userId: user.id, videoId: liked, value: 1 },
					{ userId: user.id, videoId: unrated, value: 0 },
				])
				.run()

			const result = await pruneCache({ db, now })

			expect(result).toMatchObject({ videos: 2, channels: 0 })
			expect(channelVideoIds(db, channel.id)).toEqual(
				[onPlaylist, inFeedEvent, withFeedback, hidden, liked].toSorted(),
			)
			expect(db.select().from(videoRatingsTable).all()).toMatchObject([
				{ videoId: liked, value: 1 },
			])
			expect(
				db
					.select({ id: videoDetailsTable.videoId })
					.from(videoDetailsTable)
					.all()
					.map((row) => row.id),
			).not.toContain(unreferenced)
		})

		it('deletes every video of an idle channel across batches, then the channel', async () => {
			const { db } = createTestDb()
			const channel = await idleChannel(db)
			const subscribed = await idleChannel(db)
			const fresh = await channelFactory.transient({ db }).create({ refreshedAt: now })
			const user = await userRowFactory.transient({ db }).create()
			const count = SQLITE_VAR_LIMIT * 2 + 1

			await subscriptionFactory
				.transient({ db })
				.create({ userId: user.id, channelId: subscribed.id })

			seedVideos(db, channel.id, count)
			const kept = [...seedVideos(db, subscribed.id, 3), ...seedVideos(db, fresh.id, 3)].toSorted()

			const result = await pruneCache({ db, now })

			expect(result).toMatchObject({ videos: count, channels: 1 })
			expect(db.select().from(channelsTable).where(eq(channelsTable.id, channel.id)).all()).toEqual(
				[],
			)
			expect(
				db
					.select({ id: videosTable.id })
					.from(videosTable)
					.all()
					.map((row) => row.id)
					.toSorted(),
			).toEqual(kept)
			expect(
				db
					.select({ id: videoDetailsTable.videoId })
					.from(videoDetailsTable)
					.all()
					.map((row) => row.id)
					.toSorted(),
			).toEqual(kept)
		})

		it('keeps a video that gets a reference or moves channel between batches', async () => {
			const { db } = createTestDb()
			const user = await userRowFactory.transient({ db }).create()
			const playlist = await playlistFactory.transient({ db }).create({ userId: user.id })
			const channel = await idleChannel(db)
			const fresh = await channelFactory.transient({ db }).create({ refreshedAt: now })
			const count = SQLITE_VAR_LIMIT * 2
			seedVideos(db, channel.id, count)
			let remainingThen: string[] = []

			// The job yields to the event loop after each batch; reference two of the videos it hasn't
			// reached yet as soon as the first batch is gone, and move a third to a fresh channel.
			function referenceRemaining() {
				remainingThen = channelVideoIds(db, channel.id)

				if (remainingThen.length === count) {
					setTimeout(referenceRemaining, 0)

					return
				}

				// Too few left means the job never stopped between batches; the expects say so.
				if (remainingThen.length < 3) {
					return
				}

				const [watched, shown, moved] = remainingThen
				db.insert(playlistVideosTable)
					.values({ playlistId: playlist.id, videoId: watched, rank: 'a0', addedAt: now })
					.run()
				db.insert(feedEventsTable)
					.values(feedEvent(user.id, shown, 'UCelsewhere0000000000000'))
					.run()
				db.update(videosTable).set({ channelId: fresh.id }).where(eq(videosTable.id, moved)).run()
			}

			setTimeout(referenceRemaining, 0)

			const result = await pruneCache({ db, now })

			expect(remainingThen.length).toBeGreaterThan(3)
			expect(remainingThen.length).toBeLessThan(count)
			expect(channelVideoIds(db, channel.id)).toEqual(remainingThen.slice(0, 2).toSorted())
			expect(channelVideoIds(db, fresh.id)).toEqual([remainingThen[2]])
			expect(
				db
					.select()
					.from(videoDetailsTable)
					.where(eq(videoDetailsTable.videoId, remainingThen[2]))
					.all(),
			).toHaveLength(1)
			expect(result).toMatchObject({ videos: count - 3, channels: 0 })
		})
	})
})
