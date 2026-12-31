import { linkify } from '#/lib/linkify'
import type { commentContract, commentsContract } from '#/server/invidious/contracts/comments'
import { authorThumbnails } from '#/server/invidious/urls'
import { parseViewCount } from '#/server/youtube'

import type { CommentData, CommentsDocument } from './comments'

const EDITED = ' (edited)'

/* Upstream's text node prints an empty body as "N/A"; the parser keeps '' for the native route. */
const EMPTY_CONTENT = 'N/A'

/* YouTube names the badge at 16 px; twice that is sharp on a dense screen. */
const BADGE_SIZE = 32

/* Field set and conditional fields follow upstream's JSON.build in parse_youtube. */
export function commentsJson(
	document: CommentsDocument,
	origin: string,
): typeof commentsContract.infer {
	if (document.comments.length === 0 && document.continuation === null) {
		return { comments: [] }
	}

	const result: typeof commentsContract.infer & { videoId: string } = {
		videoId: document.videoId,
		comments: document.comments.map((comment) => commentJson(comment, origin)),
	}

	if (document.commentCount !== null) {
		result.commentCount = document.commentCount
	}

	if (document.continuation !== null) {
		result.continuation = document.continuation
	}

	return result
}

function commentJson(comment: CommentData, origin: string): typeof commentContract.infer {
	const thumbnails = authorThumbnails(origin, comment.authorImage)
	const edited = comment.publishedText.endsWith(EDITED)

	const publishedText = edited
		? comment.publishedText.slice(0, -EDITED.length)
		: comment.publishedText

	const content = comment.content === '' ? EMPTY_CONTENT : comment.content

	const result: typeof commentContract.infer = {
		commentId: comment.commentId,
		author: comment.author,
		authorId: comment.authorId,
		authorUrl: `/channel/${comment.authorId}`,
		authorThumbnail: thumbnails[1]?.url ?? '',
		authorThumbnails: thumbnails,
		verified: comment.verified,
		authorIsChannelOwner: comment.authorIsChannelOwner,
		isSponsor: comment.sponsorIconUrl !== null,
		likeCount: parseViewCount(comment.likeCount),
		isPinned: comment.isPinned,
		content,
		contentHtml: linkify(content),
		isEdited: edited,
		published: comment.publishedAt === null ? 0 : Math.floor(comment.publishedAt.getTime() / 1000),
		publishedText,
	}

	const sponsorIcon = authorThumbnails(origin, comment.sponsorIconUrl, undefined, [BADGE_SIZE]).at(
		0,
	)

	if (sponsorIcon !== undefined) {
		result.sponsorIconUrl = sponsorIcon.url
	}

	if (comment.creatorHeart !== null) {
		result.creatorHeart = {
			creatorThumbnail: authorThumbnails(origin, comment.creatorHeart.thumbnail)[1]?.url ?? '',
			creatorName: comment.creatorHeart.name,
		}
	}

	if (comment.replies !== null) {
		/* Crystal treats 0 as truthy, so upstream keeps a zero count; "0" only appears without a count. */
		result.replies = {
			replyCount: parseViewCount(comment.replies.count),
			continuation: comment.replies.continuation,
		}
	}

	return result
}
