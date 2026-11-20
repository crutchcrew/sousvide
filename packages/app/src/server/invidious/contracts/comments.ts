/* Src/invidious/comments/youtube.cr parse_youtube at UPSTREAM.sha (57cc097), plus the authorThumbnails list older clients read. */
import { type } from 'arktype'

const thumbnail = type({ '+': 'reject', url: 'string', width: 'number', height: 'number' })

export const commentContract = type({
	'+': 'reject',
	commentId: 'string',
	author: 'string',
	authorId: 'string',
	authorUrl: 'string',
	authorThumbnail: 'string',
	authorThumbnails: thumbnail.array(),
	verified: 'boolean',
	authorIsChannelOwner: 'boolean',
	isSponsor: 'boolean',
	'sponsorIconUrl?': 'string',
	likeCount: 'number',
	'creatorHeart?': { '+': 'reject', creatorThumbnail: 'string', creatorName: 'string' },
	isPinned: 'boolean',
	content: 'string',
	contentHtml: 'string',
	isEdited: 'boolean',
	published: 'number',
	publishedText: 'string',
	'replies?': { '+': 'reject', replyCount: 'number', continuation: 'string' },
})

export const commentsContract = type({
	'+': 'reject',
	'commentCount?': 'number',
	videoId: 'string',
	comments: commentContract.array(),
	'continuation?': 'string',
}).or({ '+': 'reject', comments: 'never[]' })
