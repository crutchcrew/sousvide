import { type } from 'arktype'

import { cursorKind, encodeCursor, type CursorKind } from '#/server/cursor'

import type { CommentData } from './comments'

/* A YouTube comment id: letters, digits, `-` and `_`, with a `.` between a thread and its reply. */
const listPattern = /^(?:top|new|[\w-]{1,64}(?:\.[\w-]{1,64})?)$/u

const pageSchema = type({ list: listPattern, offset: '0 <= number.integer <= 100000' })

/**
 * The continuation the comments API hands out for one video: a stored list and an offset into it.
 * `list` is `top`, `new`, or the id of the comment whose replies this is. The kind names the
 * video, so another video's cursor is refused. Anything that is not a server cursor is a raw
 * YouTube token from an older client, which is served live.
 */
export function commentsCursor(videoId: string): CursorKind<typeof pageSchema> {
	return cursorKind(`comments:${videoId}`, pageSchema)
}

/*
 * A comment with replies to fetch points at its stored replies list instead of the YouTube token,
 * so a client only ever holds cursors. Inline replies (an empty token) stay as they were.
 */
export function withReplyCursor(videoId: string, comment: CommentData): CommentData {
	if (comment.replies === null || comment.replies.continuation === '') {
		return comment
	}

	const cursor = encodeCursor(commentsCursor(videoId), { list: comment.commentId, offset: 0 })

	return { ...comment, replies: { ...comment.replies, continuation: cursor } }
}
