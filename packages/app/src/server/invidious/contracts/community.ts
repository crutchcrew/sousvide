/* Src/invidious/channels/community.cr extract_channel_community at UPSTREAM.sha (57cc097); `channels/:ucid/community` and its alias `posts` both answer it. */
import { type } from 'arktype'

import { searchPlaylistContract, searchVideoContract } from './search'

const image = type({ '+': 'reject', url: 'string', width: 'number', height: 'number' })

const choice = type({
	'+': 'reject',
	text: 'string',
	'image?': image.array(),
	'isCorrect?': 'boolean',
})

const attachment = type({ '+': 'reject', type: '"image"', imageThumbnails: image.array() })
	.or({ '+': 'reject', type: '"multiImage"', images: image.array().array() })
	.or({ '+': 'reject', type: '"poll"', totalVotes: 'number', choices: choice.array() })
	.or({ '+': 'reject', type: '"quiz"', totalVotes: 'number', choices: choice.array() })
	.or({ '+': 'reject', type: '"unknown"', error: 'string' })
	.or(searchVideoContract)
	.or(searchPlaylistContract)

export const communityPostContract = type({
	'+': 'reject',
	author: 'string',
	authorThumbnails: image.array(),
	authorId: 'string',
	authorUrl: 'string',
	isEdited: 'boolean',
	content: 'string',
	contentHtml: 'string',
	published: 'number',
	publishedText: 'string',
	likeCount: 'number',
	replyCount: 'number',
	commentId: 'string',
	authorIsChannelOwner: 'boolean',
	'attachment?': attachment,
})

export const communityContract = type({
	'+': 'reject',
	authorId: 'string',
	'singlePost?': 'true',
	comments: communityPostContract.array(),
	'continuation?': 'string',
})
