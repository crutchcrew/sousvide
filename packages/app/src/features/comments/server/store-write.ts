import { and, eq, inArray, sql } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import {
	commentListItemsTable,
	commentListsTable,
	commentsTable,
} from '#/server/db/schema/comments'
import { videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'

import type { CommentData } from './comments'
import type { CommentRow, ListKey, StoredList } from './store'

/* The value an upsert would have inserted, so one statement can update every column of a batch. */
function sqlExcluded(column: keyof typeof commentsTable.$inferSelect) {
	return sql.raw(`excluded.\`${column}\``)
}

function toCommentRow(videoId: string, comment: CommentData, now: Date): CommentRow {
	return {
		id: comment.commentId,
		videoId,
		authorId: comment.authorId,
		authorHandle: comment.authorHandle,
		authorName: comment.author,
		authorImage: comment.authorImage,
		verified: comment.verified,
		authorIsChannelOwner: comment.authorIsChannelOwner,
		sponsorIconUrl: comment.sponsorIconUrl,
		likeCount: comment.likeCount,
		creatorHeart: comment.creatorHeart,
		hearted: comment.hearted,
		isPinned: comment.isPinned,
		content: comment.content,
		runs: comment.runs,
		publishedText: comment.publishedText,
		publishedAt: comment.publishedAt,
		replyCount: comment.replies?.count ?? null,
		repliesToken: comment.replies?.continuation ?? null,
		fetchedAt: now,
	}
}

/** Inserts an id-only video row so comments can reference a video nobody has fetched yet. */
function ensureVideo(database: Db, videoId: string): void {
	database.insert(videosTable).values({ id: videoId }).onConflictDoNothing().run()
}

/** What an import wrote: a page of comments, as parsed, and when it was fetched. */
export interface ListPage {
	commentCount: number | null
	comments: CommentData[]
	continuation: string | null
	now: Date
}

function uniqueComments(comments: CommentData[]): CommentData[] {
	/* A page can repeat a comment (a pinned one also listed in the thread): the last copy wins. */
	const byId = new Map(comments.map((comment) => [comment.commentId, comment]))

	return [...byId.values()]
}

function upsertComments(database: Db, videoId: string, page: ListPage): void {
	const rows = uniqueComments(page.comments).map((comment) =>
		toCommentRow(videoId, comment, page.now),
	)

	if (rows.length === 0) {
		return
	}

	database
		.insert(commentsTable)
		.values(rows)
		.onConflictDoUpdate({
			target: commentsTable.id,
			set: {
				videoId: sqlExcluded('videoId'),
				authorId: sqlExcluded('authorId'),
				authorHandle: sqlExcluded('authorHandle'),
				authorName: sqlExcluded('authorName'),
				authorImage: sqlExcluded('authorImage'),
				verified: sqlExcluded('verified'),
				authorIsChannelOwner: sqlExcluded('authorIsChannelOwner'),
				sponsorIconUrl: sqlExcluded('sponsorIconUrl'),
				likeCount: sqlExcluded('likeCount'),
				creatorHeart: sqlExcluded('creatorHeart'),
				hearted: sqlExcluded('hearted'),
				isPinned: sqlExcluded('isPinned'),
				content: sqlExcluded('content'),
				runs: sqlExcluded('runs'),
				publishedText: sqlExcluded('publishedText'),
				publishedAt: sqlExcluded('publishedAt'),
				replyCount: sqlExcluded('replyCount'),
				repliesToken: sqlExcluded('repliesToken'),
				fetchedAt: sqlExcluded('fetchedAt'),
			},
		})
		.run()
}

function listCondition({ videoId, list }: ListKey) {
	return and(eq(commentListItemsTable.videoId, videoId), eq(commentListItemsTable.list, list))
}

function insertItems(
	database: Db,
	key: ListKey,
	{ from, ids }: { from: number; ids: string[] },
): void {
	if (ids.length === 0) {
		return
	}

	database
		.insert(commentListItemsTable)
		.values(ids.map((commentId, index) => ({ ...key, position: from + index, commentId })))
		.run()
}

function upsertList(
	database: Db,
	key: ListKey,
	values: Omit<StoredList, 'fetchedAt'> & { fetchedAt: Date },
) {
	database
		.insert(commentListsTable)
		.values({ ...key, ...values })
		.onConflictDoUpdate({
			target: [commentListsTable.videoId, commentListsTable.list],
			set: values,
		})
		.run()
}

/**
 * Replaces a list with a freshly imported first page: the comments are upserted, the stored order
 * is swapped for the page's, and the list's continuation, size and age are reset. One transaction.
 */
export function replaceList(key: ListKey, page: ListPage, database: Db = defaultDb): void {
	database.transaction(
		(tx) => {
			ensureVideo(tx, key.videoId)
			upsertComments(tx, key.videoId, page)
			tx.delete(commentListItemsTable).where(listCondition(key)).run()

			const ids = uniqueComments(page.comments).map((comment) => comment.commentId)

			upsertList(tx, key, {
				commentCount: page.commentCount,
				disabled: false,
				continuation: page.continuation,
				size: ids.length,
				fetchedAt: page.now,
			})
			insertItems(tx, key, { from: 0, ids })
		},
		{ behavior: 'immediate' },
	)
}

/** Which of `ids` the list already holds: a lookup of just those, not a load of the whole list. */
function storedIds(database: Db, key: ListKey, ids: string[]): Set<string> {
	if (ids.length === 0) {
		return new Set()
	}

	const rows = database
		.select({ commentId: commentListItemsTable.commentId })
		.from(commentListItemsTable)
		.where(and(listCondition(key), inArray(commentListItemsTable.commentId, ids)))
		.all()

	return new Set(rows.map((row) => row.commentId))
}

/**
 * Appends a page that follows the stored items. Returns false, storing nothing, when the list
 * moved on since the page was requested (a refresh replaced it, or another append won): the
 * continuation the page came from is no longer the list's.
 */
export function appendToList(
	key: ListKey,
	page: ListPage & { after: string },
	database: Db = defaultDb,
): boolean {
	return database.transaction(
		(tx) => {
			const stored = tx
				.select({ continuation: commentListsTable.continuation, size: commentListsTable.size })
				.from(commentListsTable)
				.where(
					and(eq(commentListsTable.videoId, key.videoId), eq(commentListsTable.list, key.list)),
				)
				.get()

			if (stored?.continuation !== page.after) {
				return false
			}

			upsertComments(tx, key.videoId, page)

			/* A page can repeat what is stored (a refresh shifted the list): keep one position each. */
			const incoming = uniqueComments(page.comments).map((comment) => comment.commentId)

			const known = storedIds(tx, key, incoming)

			const ids = incoming.filter((id) => !known.has(id))

			insertItems(tx, key, { from: stored.size, ids })
			tx.update(commentListsTable)
				.set({ continuation: page.continuation, size: stored.size + ids.length })
				.where(
					and(eq(commentListsTable.videoId, key.videoId), eq(commentListsTable.list, key.list)),
				)
				.run()

			return true
		},
		{ behavior: 'immediate' },
	)
}

/** Stores that YouTube turned comments off, so repeat requests don't ask it again. */
export function storeDisabled(key: ListKey, now: Date, database: Db = defaultDb): void {
	database.transaction(
		(tx) => {
			ensureVideo(tx, key.videoId)
			tx.delete(commentListItemsTable).where(listCondition(key)).run()
			upsertList(tx, key, {
				commentCount: null,
				disabled: true,
				continuation: null,
				size: 0,
				fetchedAt: now,
			})
		},
		{ behavior: 'immediate' },
	)
}
