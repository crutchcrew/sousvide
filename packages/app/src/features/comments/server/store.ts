import { and, asc, eq, gte, lt } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import {
	commentListItemsTable,
	commentListsTable,
	commentsTable,
} from '#/server/db/schema/comments'
import type { LibraryDb as Db } from '#/server/db/types'

import type { CommentData } from './comments'
import { withReplyCursor } from './cursor'

/** One stored list: a video's `top` or `new` comments, or `list` = a comment id for its replies. */
export interface ListKey {
	videoId: string
	list: string
}

export interface StoredList {
	commentCount: number | null
	disabled: boolean
	/** YouTube's token for the page after the stored items; null when the list is exhausted. */
	continuation: string | null
	size: number
	fetchedAt: Date
}

export type CommentRow = typeof commentsTable.$inferSelect

function toCommentData(row: CommentRow): CommentData {
	return {
		commentId: row.id,
		author: row.authorName,
		authorId: row.authorId,
		authorHandle: row.authorHandle,
		authorImage: row.authorImage,
		verified: row.verified,
		authorIsChannelOwner: row.authorIsChannelOwner,
		sponsorIconUrl: row.sponsorIconUrl,
		likeCount: row.likeCount,
		creatorHeart: row.creatorHeart,
		hearted: row.hearted,
		isPinned: row.isPinned,
		content: row.content,
		runs: row.runs,
		publishedText: row.publishedText,
		publishedAt: row.publishedAt,
		replies:
			row.repliesToken === null
				? null
				: { count: row.replyCount ?? '0', continuation: row.repliesToken },
	}
}

export function readList({ videoId, list }: ListKey, database: Db = defaultDb): StoredList | null {
	const row = database
		.select({
			commentCount: commentListsTable.commentCount,
			disabled: commentListsTable.disabled,
			continuation: commentListsTable.continuation,
			size: commentListsTable.size,
			fetchedAt: commentListsTable.fetchedAt,
		})
		.from(commentListsTable)
		.where(and(eq(commentListsTable.videoId, videoId), eq(commentListsTable.list, list)))
		.get()

	return row ?? null
}

/** Items `[offset, offset + limit)` of a list, in YouTube's order: one range scan on the primary key. */
export function readItems(
	{ videoId, list }: ListKey,
	{ offset, limit }: { offset: number; limit: number },
	database: Db = defaultDb,
): CommentData[] {
	return database
		.select({ comment: commentsTable })
		.from(commentListItemsTable)
		.innerJoin(commentsTable, eq(commentsTable.id, commentListItemsTable.commentId))
		.where(
			and(
				eq(commentListItemsTable.videoId, videoId),
				eq(commentListItemsTable.list, list),
				gte(commentListItemsTable.position, offset),
				lt(commentListItemsTable.position, offset + limit),
			),
		)
		.orderBy(asc(commentListItemsTable.position))
		.all()
		.map((row) => toCommentData(row.comment))
}

/** The YouTube replies token of a stored comment of this video, or null when it has none. */
export function readRepliesToken(
	videoId: string,
	commentId: string,
	database: Db = defaultDb,
): string | null {
	const row = database
		.select({ videoId: commentsTable.videoId, token: commentsTable.repliesToken })
		.from(commentsTable)
		.where(eq(commentsTable.id, commentId))
		.get()

	return row?.videoId === videoId && row.token !== '' ? row.token : null
}

export interface CommentsSummary {
	count: number | null
	disabled: boolean
	preview: CommentData | null
}

/**
 * The teaser for a video's top list: its header row and the position-0 comment, two primary-key
 * reads. Null when no top list was imported yet.
 */
export function getCommentsSummary(
	videoId: string,
	database: Db = defaultDb,
): CommentsSummary | null {
	const key = { videoId, list: 'top' }
	const list = readList(key, database)

	if (list === null) {
		return null
	}

	const [preview = null] = readItems(key, { offset: 0, limit: 1 }, database)

	return {
		count: list.commentCount,
		disabled: list.disabled,
		preview: preview === null ? null : withReplyCursor(videoId, preview),
	}
}
