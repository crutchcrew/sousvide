import { describe, expect, it } from 'bun:test'

import { assertContract } from '#/server/invidious/contracts/assert'
import { popularContract } from '#/server/invidious/contracts/popular'
import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { channelFactory } from '#tests/factories/channel'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { popularVideos } from './popular'

const NOW = Date.UTC(2026, 5, 10, 12)

describe('popular', () => {
	it('lists the newest public uploads across channels, newest first, and is empty without any', async () => {
		const { db } = createTestDb()
		const origin = 'https://sousvide.test'

		expect(popularVideos(origin, db, { now: NOW })).toEqual([])

		const chef = await channelFactory.transient({ db }).create({ title: 'Chef' })
		const gone = await channelFactory.transient({ db }).create({ deleted: true })

		await videoFactory.transient({ db }).create({
			id: 'older000001',
			channelId: chef.id,
			title: 'Older',
			duration: 90,
			views: 12,
			publishedAt: new Date(NOW - 3 * 86_400_000),
		})

		await videoFactory.transient({ db }).create({
			id: 'newer000001',
			channelId: chef.id,
			title: 'Newer',
			views: null,
			publishedAt: new Date(NOW - 7_200_000),
		})

		await videoFactory.transient({ db }).create({
			id: 'hidden00001',
			channelId: gone.id,
			publishedAt: new Date(NOW - 1000),
		})

		await videoFactory.transient({ db }).create({
			id: 'member00001',
			channelId: chef.id,
			membersOnly: true,
			publishedAt: new Date(NOW - 1000),
		})

		await videoFactory.transient({ db }).create({
			id: 'unlisted001',
			channelId: chef.id,
			unlisted: true,
			publishedAt: new Date(NOW - 1000),
		})

		await videoFactory.transient({ db }).create({ id: 'stub0000001', channelId: chef.id })

		const body = popularVideos(origin, db, { now: NOW })

		assertContract(popularContract, body)
		expect(body).toMatchObject([
			{
				type: 'shortVideo',
				videoId: 'newer000001',
				title: 'Newer',
				lengthSeconds: 0,
				author: 'Chef',
				authorId: chef.id,
				authorUrl: `/channel/${chef.id}`,
				published: (NOW - 7_200_000) / 1000,
				publishedText: '2 hours ago',
				viewCount: null,
			},
			{ videoId: 'older000001', lengthSeconds: 90, publishedText: '3 days ago', viewCount: 12 },
		])
		expect(body[0]?.videoThumbnails).toHaveLength(9)
	})

	it('leaves out channels on the AiSList', async () => {
		const { db } = createTestDb()
		const chef = await channelFactory.transient({ db }).create()
		const listed = await channelFactory.transient({ db }).create()

		await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.id })

		await videoFactory.transient({ db }).create({
			id: 'chef0000001',
			channelId: chef.id,
			publishedAt: new Date(NOW - 7_200_000),
		})

		await videoFactory.transient({ db }).create({
			id: 'slop0000001',
			channelId: listed.id,
			publishedAt: new Date(NOW - 3_600_000),
		})

		expect(popularVideos('https://sousvide.test', db, { now: NOW })).toMatchObject([
			{ videoId: 'chef0000001', authorId: chef.id },
		])
	})

	it('keeps channels on the AiSList when the caller opts out of hiding them', async () => {
		const { db } = createTestDb()
		const listed = await channelFactory.transient({ db }).create()

		await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.id })

		await videoFactory.transient({ db }).create({
			id: 'slop0000002',
			channelId: listed.id,
			publishedAt: new Date(NOW - 3_600_000),
		})

		expect(
			popularVideos('https://sousvide.test', db, { now: NOW, hideAiChannels: false }),
		).toMatchObject([{ videoId: 'slop0000002', authorId: listed.id }])
	})
})
