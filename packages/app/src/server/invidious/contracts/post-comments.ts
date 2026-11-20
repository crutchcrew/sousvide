/* Src/invidious/comments/youtube.cr parse_youtube with is_post at UPSTREAM.sha (57cc097): `postId` in place of `videoId`. */
import { type } from 'arktype'

import { commentContract } from './comments'

export const postCommentsContract = type({
	'+': 'reject',
	'commentCount?': 'number',
	postId: 'string',
	comments: commentContract.array(),
	'continuation?': 'string',
}).or({ '+': 'reject', comments: 'never[]' })
