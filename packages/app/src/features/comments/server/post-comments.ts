import { browse } from '#/server/channel'
import { youtube } from '#/server/youtube'

import { isCommentsDisabledError, parseCommentsPage, type CommentsDocument } from './comments'

export interface PostCommentsOptions {
	/** The channel that wrote the post; YouTube's first-page token names both. */
	channelId: string
	/** YouTube's own token for a later page or a thread's replies; null for the first page. */
	continuation: string | null
	sortBy: 'top' | 'new'
}

type Page = Parameters<typeof parseCommentsPage>[1]

/* One browse call per page: the first page builds the sort token, later pages replay the client's. */
async function loadPage(postId: string, options: PostCommentsOptions): Promise<Page> {
	const page = await browse(async () => {
		const client = await youtube()

		if (options.continuation !== null) {
			return client.actions.execute('/browse', { continuation: options.continuation, parse: true })
		}

		const comments = await client.getPostComments(
			postId,
			options.channelId,
			options.sortBy === 'new' ? 'NEWEST_FIRST' : 'TOP_COMMENTS',
		)

		return comments.page
	})

	return page
}

/**
 * One page of a community post's comments, or of one thread's replies, straight from YouTube. The
 * comment store is keyed by video, so a post's comments are neither stored nor given server
 * cursors: `continuation` is YouTube's token, as upstream hands it out. The document's `videoId`
 * holds the post id. A post with comments turned off answers an empty page.
 */
export async function getPostComments(
	postId: string,
	options: PostCommentsOptions,
): Promise<CommentsDocument> {
	try {
		return parseCommentsPage(postId, await loadPage(postId, options))
	} catch (error) {
		if (error instanceof Error && isCommentsDisabledError(error)) {
			return { videoId: postId, commentCount: null, comments: [], continuation: null }
		}

		throw error
	}
}
