/* Upstream src/invidious/channels/channels.cr ChannelVideo#to_json at UPSTREAM.sha
 * (57cc097), plus the live/premium/upcoming flags required by the reviewed client contract. */
import { type } from 'arktype'

import { videoThumbnail } from './thumbnail'

export const channelVideoContract = type({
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
