import { describe, expect, it } from 'bun:test'

import {
	commentListItemsTable,
	commentListsTable,
	commentsTable,
} from '#/server/db/schema/comments'
import {
	commentListItemRowFactory,
	commentListRowFactory,
	commentRowFactory,
} from '#tests/factories/comment-rows'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { pruneCache } from './prune-cache'

const now = new Date('2026-06-30T12:00:00Z')

const DAY = 24 * 60 * 60_000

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
})
