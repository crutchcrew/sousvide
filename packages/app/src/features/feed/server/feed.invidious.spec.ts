import { describe, expect, it } from 'bun:test'

import { assertContract } from '#/server/invidious/contracts/assert'
import { authFeedContract } from '#/server/invidious/contracts/auth-feed'
import { toUser } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { feedCardFactory } from '#tests/factories/feed-card'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { listSubscriptionVideos } from './feed'
import { channelVideo, feedPagination } from './feed.invidious'

const { db } = createTestDb()

describe('feed.invidious', () => {
	it('ChannelVideo contains the full compatibility shape and nine local thumbnails', () => {
		const card = feedCardFactory.build({ publishedAt: 1000, duration: 42, views: 12 })
		const video = channelVideo(card, 'https://local.test', 61_000)
		assertContract(authFeedContract, { notifications: [], videos: [video] })
		expect(video).toMatchObject({
			type: 'shortVideo',
			title: card.title,
			videoId: card.id,
			lengthSeconds: 42,
			author: card.channel.displayName,
			authorId: card.channel.id,
			authorUrl: `/channel/${card.channel.id}`,
			published: 1,
			publishedText: '1 minute ago',
			viewCount: 12,
			liveNow: false,
			premium: false,
			isUpcoming: false,
		})
		expect(video.videoThumbnails.map(({ quality, url }) => [quality, url.split('?')[0]])).toEqual([
			['maxres', `https://local.test/vi/${card.id}/maxres.jpg`],
			['maxresdefault', `https://local.test/vi/${card.id}/maxresdefault.jpg`],
			['sddefault', `https://local.test/vi/${card.id}/sddefault.jpg`],
			['high', `https://local.test/vi/${card.id}/hqdefault.jpg`],
			['medium', `https://local.test/vi/${card.id}/mqdefault.jpg`],
			['default', `https://local.test/vi/${card.id}/default.jpg`],
			['start', `https://local.test/vi/${card.id}/1.jpg`],
			['middle', `https://local.test/vi/${card.id}/2.jpg`],
			['end', `https://local.test/vi/${card.id}/3.jpg`],
		])
	})

	it('feed pagination defaults, clamps limits and caps the offset', () => {
		expect([
			feedPagination(new URL('https://local.test')),
			feedPagination(new URL('https://local.test?max_results=999&page=999')),
			feedPagination(new URL('https://local.test?max_results=-5&page=0')),
		]).toEqual([
			{ limit: 40, offset: 0 },
			{ limit: 100, offset: 1000 },
			{ limit: 1, offset: 0 },
		])
	})

	it('subscription feed offsets select the next page from local rows', async () => {
		const owner = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create()
		await subscriptionFactory.transient({ db }).create({ userId: owner.id, channelId: channel.id })

		const older = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, publishedAt: new Date(1000) })

		await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, publishedAt: new Date(2000) })

		const page = await listSubscriptionVideos(
			toUser(owner),
			{ since: new Date(0), limit: 1, offset: 1 },
			db,
		)

		expect(page.videos.map(({ id }) => id)).toEqual([older.id])
	})
})
