import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { encodeCursor } from '#/server/cursor'
import { commentsTable } from '#/server/db/schema/comments'
import { videosTable } from '#/server/db/schema/youtube'
import { commentDataFactory } from '#tests/factories/comment'
import { createTestDb } from '#tests/setup/db'

import type { CommentData } from './comments'
import { commentsCursor } from './cursor'
import { getCommentsSummary, readItems, readList, readRepliesToken } from './store'
import { appendToList, replaceList, storeDisabled } from './store-write'

const videoId = 'dQw4w9WgXcQ'

const top = { videoId, list: 'top' }

const first20 = { offset: 0, limit: 20 }

const now = new Date('2026-06-15T12:00:00Z')

function pageOf(comments: CommentData[], continuation: string | null = null, commentCount = null) {
	return { comments, continuation, commentCount, now }
}

describe('comment store', () => {
	describe('replaceList', () => {
		it('stores a page in order and reads it back unchanged', () => {
			const { db } = createTestDb()

			const chefComment = commentDataFactory.build({
				authorHandle: 'chef',
				authorImage: 'https://yt3.ggpht.com/avatar=s88-c-k',
				verified: true,
				sponsorIconUrl: 'https://yt3.ggpht.com/badge',
				creatorHeart: { thumbnail: 'https://yt3.ggpht.com/creator=s48', name: 'Chef' },
				hearted: true,
				likeCount: '1.2K',
				runs: [
					{ text: 'Jump to ' },
					{ text: '0:42', url: '/watch?v=dQw4w9WgXcQ', startSeconds: 42 },
				],
				publishedText: '2 years ago (edited)',
				publishedAt: new Date('2024-06-15T12:00:00Z'),
				replies: { count: '4', continuation: 'replies-token' },
			})

			const plainComment = commentDataFactory.build()

			replaceList(top, { ...pageOf([chefComment, plainComment], 'next'), commentCount: 42 }, db)

			expect(readList(top, db)).toEqual({
				commentCount: 42,
				disabled: false,
				continuation: 'next',
				size: 2,
				fetchedAt: now,
			})
			expect(readItems(top, first20, db)).toEqual([chefComment, plainComment])
			expect(readItems(top, { offset: 1, limit: 20 }, db)).toEqual([plainComment])
		})

		it('inserts a stub video row when the video is unknown', () => {
			const { db } = createTestDb()

			replaceList(top, pageOf([]), db)

			expect(db.select().from(videosTable).where(eq(videosTable.id, videoId)).all()).toMatchObject([
				{ id: videoId, title: null, updatedAt: null },
			])
		})

		it('swaps the stored order for the new page and keeps old comment rows', () => {
			const { db } = createTestDb()
			const [firstComment, secondComment, thirdComment] = commentDataFactory.buildList(3)

			replaceList(top, pageOf([firstComment, secondComment], 'a'), db)
			replaceList(top, pageOf([thirdComment, firstComment]), db)

			expect(readItems(top, first20, db)).toEqual([thirdComment, firstComment])
			expect(readList(top, db)).toMatchObject({ continuation: null, size: 2 })
			expect(db.select().from(commentsTable).all()).toHaveLength(3)
		})

		it('keeps one list per sort and per replies parent', () => {
			const { db } = createTestDb()
			const [topComment, newComment, replyComment] = commentDataFactory.buildList(3)
			const replies = { videoId, list: topComment.commentId }

			replaceList(top, pageOf([topComment]), db)
			replaceList({ videoId, list: 'new' }, pageOf([newComment]), db)
			replaceList(replies, pageOf([replyComment]), db)

			expect(readItems(top, first20, db)).toEqual([topComment])
			expect(readItems({ videoId, list: 'new' }, first20, db)).toEqual([newComment])
			expect(readItems(replies, first20, db)).toEqual([replyComment])
		})

		it('stores a comment repeated within a page once', () => {
			const { db } = createTestDb()
			const repeatedComment = commentDataFactory.build()

			replaceList(top, pageOf([repeatedComment, repeatedComment]), db)

			expect(readList(top, db)).toMatchObject({ size: 1 })
		})
	})

	describe('appendToList', () => {
		it('continues the positions of the stored items and moves the continuation on', () => {
			const { db } = createTestDb()
			const [firstComment, secondComment, thirdComment] = commentDataFactory.buildList(3)

			replaceList(top, { ...pageOf([firstComment, secondComment], 'a'), commentCount: 9 }, db)

			const stored = appendToList(top, { ...pageOf([secondComment, thirdComment]), after: 'a' }, db)

			expect(stored).toBe(true)
			expect(readItems(top, first20, db)).toEqual([firstComment, secondComment, thirdComment])
			expect(readList(top, db)).toMatchObject({ commentCount: 9, continuation: null, size: 3 })
		})

		it('stores nothing when the list moved on from the page it was fetched for', () => {
			const { db } = createTestDb()
			const [firstComment, secondComment] = commentDataFactory.buildList(2)

			replaceList(top, pageOf([firstComment], 'b'), db)

			const stored = appendToList(top, { ...pageOf([secondComment]), after: 'a' }, db)

			expect(stored).toBe(false)
			expect(readItems(top, first20, db)).toEqual([firstComment])
		})
	})

	describe('storeDisabled', () => {
		it('records a list with comments turned off', () => {
			const { db } = createTestDb()

			storeDisabled(top, now, db)

			expect(readList(top, db)).toEqual({
				commentCount: null,
				disabled: true,
				continuation: null,
				size: 0,
				fetchedAt: now,
			})
			expect(getCommentsSummary(videoId, db)).toEqual({
				count: null,
				disabled: true,
				preview: null,
			})
		})
	})

	describe('getCommentsSummary', () => {
		it('returns null before a top list was imported', () => {
			const { db } = createTestDb()

			expect(getCommentsSummary(videoId, db)).toBeNull()
		})

		it('returns the header count and the first top comment, with a cursor to its replies', () => {
			const { db } = createTestDb()

			const firstComment = commentDataFactory.build({
				replies: { count: '2', continuation: 'tok' },
			})

			const secondComment = commentDataFactory.build()

			replaceList(top, { ...pageOf([firstComment, secondComment]), commentCount: 4300 }, db)

			expect(getCommentsSummary(videoId, db)).toEqual({
				count: 4300,
				disabled: false,
				preview: {
					...firstComment,
					replies: {
						count: '2',
						continuation: encodeCursor(commentsCursor(videoId), {
							list: firstComment.commentId,
							offset: 0,
						}),
					},
				},
			})
		})
	})

	describe('readRepliesToken', () => {
		it('returns the token of a stored comment of this video only', () => {
			const { db } = createTestDb()

			const threadComment = commentDataFactory.build({
				replies: { count: '2', continuation: 'tok' },
			})

			const inlineComment = commentDataFactory.build({
				replies: { count: '1', continuation: '' },
			})

			replaceList(top, pageOf([threadComment, inlineComment]), db)

			expect(readRepliesToken(videoId, threadComment.commentId, db)).toBe('tok')
			expect(readRepliesToken(videoId, inlineComment.commentId, db)).toBeNull()
			expect(readRepliesToken('aaaaaaaaaaa', threadComment.commentId, db)).toBeNull()
			expect(readRepliesToken(videoId, 'missing', db)).toBeNull()
		})
	})
})
