/* Src/invidious/channels/channels.cr ChannelVideo#to_json at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

export const popularContract = type({
	'+': 'reject',
	type: '"shortVideo"',
	title: 'string',
	videoId: 'string',
	videoThumbnails: type({
		'+': 'reject',
		quality: 'string',
		url: 'string',
		width: 'number',
		height: 'number',
	}).array(),
	lengthSeconds: 'number',
	author: 'string',
	authorId: 'string',
	authorUrl: 'string',
	published: 'number',
	publishedText: 'string',
	viewCount: 'number | null',
}).array()
