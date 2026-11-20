/* Upstream src/invidious/channels/channels.cr ChannelVideo#to_json at UPSTREAM.sha
 * (57cc097), plus the live/premium/upcoming flags required by the reviewed client contract. */
import { type } from 'arktype'

export const channelVideoContract = type({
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
	viewCount: 'number',
	liveNow: 'boolean',
	premium: 'boolean',
	isUpcoming: 'boolean',
})

/* Upstream src/invidious/routes/api/v1/authenticated.cr#get_feed at UPSTREAM.sha. */
export const authFeedContract = type({
	'+': 'reject',
	notifications: 'unknown[]',
	videos: channelVideoContract.array(),
})
