import { type } from 'arktype'

import {
	assertSchema,
	channelId,
	nonEmpty,
	nonNegativeNumber,
	positiveNumber,
	registerProbe,
	SAMPLES,
	videoCards,
	videoId,
} from '#/server/canary'
import { fetchChannelPage, fetchRss } from '#/server/channel'

import { fetchChannelTabData } from './server'

export const rssUploads = type({
	id: videoId,
	channelId,
	title: nonEmpty,
	uploadedAt: positiveNumber,
	views: nonNegativeNumber,
})
	.array()
	.atLeastLength(3)

const channelPage = type({
	metadata: { external_id: type.unit(SAMPLES.channel), title: nonEmpty },
	has_videos: 'true',
})

const channelPlaylists = type({
	playlists: type({
		// oxlint-disable-next-line eslint/require-unicode-regexp
		id: /^[\w-]+$/,
		title: nonEmpty,
		// oxlint-disable-next-line eslint/require-unicode-regexp
		videoCount: /\d/,
	})
		.array()
		.atLeastLength(1),
})

registerProbe('rss', async () => {
	assertSchema(rssUploads, await fetchRss(SAMPLES.channel))
})

registerProbe('channel', async () => {
	assertSchema(channelPage, await fetchChannelPage(SAMPLES.channel))
})

registerProbe('channel-videos', async () => {
	// oxlint-disable-next-line unicorn/no-await-expression-member
	assertSchema(videoCards, (await fetchChannelTabData(SAMPLES.channel, 'videos')).videos)
})

registerProbe('channel-playlists', async () => {
	assertSchema(channelPlaylists, await fetchChannelTabData(SAMPLES.channel, 'playlists'))
})
