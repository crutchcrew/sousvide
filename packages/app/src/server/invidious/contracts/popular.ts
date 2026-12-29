/* Src/invidious/channels/channels.cr ChannelVideo#to_json at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

import { videoThumbnail } from './thumbnail'

export const popularContract = type({
	'+': 'reject',
	type: '"shortVideo"',
	title: 'string',
	videoId: 'string',
	videoThumbnails: videoThumbnail.array(),
	lengthSeconds: 'number',
	author: 'string',
	authorId: 'string',
	authorUrl: 'string',
	published: 'number',
	publishedText: 'string',
	viewCount: 'number | null',
}).array()
