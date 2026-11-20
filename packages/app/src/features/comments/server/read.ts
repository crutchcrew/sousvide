import { decodeCursor, encodeCursor, isServerCursor } from '#/server/cursor'
import { db as defaultDb } from '#/server/db'
import type { LibraryDb as Db } from '#/server/db/types'

import { getComments, type CommentData, type CommentsDocument } from './comments'
import { commentsCursor, withReplyCursor } from './cursor'
import { appendNextPage, CommentsDisabledError, importList, refreshInBackground } from './import'
import { readItems, readList, type ListKey, type StoredList } from './store'

const PAGE_SIZE = 20

const HOUR = 60 * 60_000

/** A stored list older than this still serves, while a background import replaces it. */
export const LIST_TTL_MS = 6 * HOUR

/** A YouTube page can overlap what is stored, so filling one API page may take a few of them. */
const MAX_APPENDS = 3

export interface ReadCommentsOptions {
	sortBy: 'top' | 'new'
	/** A cursor from an earlier page, a raw YouTube token from an older client, or null for page one. */
	continuation: string | null
}

/** Fills one API page from the stored items, importing or appending from YouTube when they run out. */
async function fillPage(
	key: ListKey,
	offset: number,
	database: Db,
): Promise<{ list: StoredList; comments: CommentData[] }> {
	let list = readList(key, database)

	if (list === null) {
		await importList(key, database)
		list = readList(key, database)
	}

	if (list === null) {
		throw new Error(`Comments list ${key.videoId}/${key.list} was not stored after its import`)
	}

	if (list.disabled) {
		if (Date.now() - list.fetchedAt.getTime() > LIST_TTL_MS) {
			refreshInBackground(key, database)
		}

		throw new CommentsDisabledError()
	}

	if (Date.now() - list.fetchedAt.getTime() > LIST_TTL_MS) {
		refreshInBackground(key, database)
	}

	let comments = readItems(key, { offset, limit: PAGE_SIZE }, database)

	for (
		let appends = 0;
		comments.length < PAGE_SIZE && list.continuation !== null && appends < MAX_APPENDS;
		appends += 1
	) {
		const token = list.continuation

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Each page's token comes from the previous one.
			await appendNextPage(key, token, database)
		} catch (error) {
			/* Stale is fine: serve what is stored, and only fail a request that has nothing to show. */
			if (comments.length === 0) {
				throw error
			}

			break
		}

		list = readList(key, database) ?? list
		comments = readItems(key, { offset, limit: PAGE_SIZE }, database)

		/* The list did not move (the list was replaced meanwhile, or YouTube repeated its token). */
		if (list.continuation === token) {
			break
		}
	}

	return { list, comments }
}

/**
 * One page of a video's comments, or of one thread's replies, from the store. A list that was never
 * imported is imported first; one that runs out is extended from YouTube; one past its TTL is served
 * and refreshed in the background. A raw YouTube token (an older client's continuation) is served
 * live and left unstored. Throws `CommentsDisabledError` when comments are off.
 */
export async function readComments(
	videoId: string,
	options: ReadCommentsOptions,
	database: Db = defaultDb,
): Promise<CommentsDocument> {
	if (options.continuation !== null && !isServerCursor(options.continuation)) {
		return getComments(videoId, { continuation: options.continuation, sortBy: options.sortBy })
	}

	const cursor =
		options.continuation === null
			? { list: options.sortBy, offset: 0 }
			: decodeCursor(commentsCursor(videoId), options.continuation)

	const { list, comments } = await fillPage({ videoId, list: cursor.list }, cursor.offset, database)
	const end = cursor.offset + comments.length

	return {
		videoId,
		commentCount: cursor.offset === 0 ? list.commentCount : null,
		comments: comments.map((comment) => withReplyCursor(videoId, comment)),
		continuation:
			comments.length > 0 && (end < list.size || list.continuation !== null)
				? encodeCursor(commentsCursor(videoId), { list: cursor.list, offset: end })
				: null,
	}
}
