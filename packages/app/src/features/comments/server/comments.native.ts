import { Utils } from 'youtubei.js'

import type { VideoUrlOptions } from '#/server/invidious/video-formats'
import { CircuitOpenError, UpstreamHttpError } from '#/server/upstream'
import { signedAvatarUrl } from '#/server/video.native'
import { parseViewCount } from '#/server/youtube'

import type { NativeComment, NativeComments, NativeCommentsSummary } from '../shared/comments'
import type { CommentData, CommentsDocument } from './comments'
import type { CommentsSummary } from './store'

type ImageOptions = Pick<VideoUrlOptions, 'origin' | 'now'>

const EDITED = ' (edited)'

/** The document for a video with comments turned off. */
export const COMMENTS_DISABLED: NativeComments = {
	commentsDisabled: true,
	commentCount: null,
	comments: [],
	nextCursor: null,
}

export function nativeComments(document: CommentsDocument, options: ImageOptions): NativeComments {
	return {
		commentsDisabled: false,
		commentCount: document.commentCount,
		comments: document.comments.map((comment) => nativeComment(comment, options)),
		nextCursor: document.continuation,
	}
}

/** The watch page teaser as the API serves it, for the route and for server-side rendering. */
export function nativeCommentsSummary(
	summary: CommentsSummary,
	options: ImageOptions,
): NativeCommentsSummary {
	return {
		count: summary.count,
		disabled: summary.disabled,
		preview: summary.preview === null ? null : nativeComment(summary.preview, options),
	}
}

export function nativeComment(comment: CommentData, options: ImageOptions): NativeComment {
	const edited = comment.publishedText.endsWith(EDITED)

	const publishedText = edited
		? comment.publishedText.slice(0, -EDITED.length)
		: comment.publishedText

	const replyCount = parseViewCount(comment.replies?.count)

	return {
		id: comment.commentId,
		author: {
			channelId: comment.authorId,
			handle: comment.authorHandle,
			name: comment.author,
			avatarUrl: signedAvatarUrl(comment.authorImage, options),
			isVerified: comment.verified,
		},
		isChannelOwner: comment.authorIsChannelOwner,
		isPinned: comment.isPinned,
		isHearted: comment.hearted,
		isMember: comment.sponsorIconUrl !== null,
		text: comment.content,
		runs: comment.runs,
		publishedText,
		published: comment.publishedAt?.toISOString() ?? null,
		isEdited: edited,
		likeCount: parseViewCount(comment.likeCount),
		replyCount,
		/*
		 * A thread whose first replies came inline has no token to page with, and a reply
		 * (replyCount 0) can still carry an unrelated "more replies" token: neither is
		 * something a client should page.
		 */
		repliesCursor:
			comment.replies === null || comment.replies.continuation === '' || replyCount === 0
				? null
				: comment.replies.continuation,
	}
}

// oxlint-disable-next-line eslint/prefer-named-capture-group -- Only the status is read.
const STATUS = /\bstatus code (\d{3})\b/iu

/**
 * Whether a comments load failed because YouTube is limiting or failing us, so the native route
 * answers its 503. youtubei.js has no typed HTTP error: the status sits in the message.
 */
export function isCommentsUpstreamFailure(error: Error): boolean {
	if (error instanceof CircuitOpenError || error instanceof UpstreamHttpError) {
		return true
	}

	if (!(error instanceof Utils.InnertubeError)) {
		return false
	}

	const status = Number(STATUS.exec(error.message)?.[1])

	return status === 429 || (status >= 500 && status < 600)
}
