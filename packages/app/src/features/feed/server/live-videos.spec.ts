import { describe, expect, it, mock } from 'bun:test'

import { hiddenChannelsTable } from '#/server/db/schema/feed'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { fetchLiveVideos } from './feed'

const { db } = createTestDb()

describe('fetchLiveVideos', () => {
	describe('past streams', () => {
		it('returns nothing for an account without subscriptions', async () => {
			const user = await userRowFactory.transient({ db }).create()
			const fetchStreams = mock().mockResolvedValue([])

			expect(await fetchLiveVideos(user, db, fetchStreams)).toEqual({
				liveVideos: [],
				pastStreams: [],
				caughtUp: false,
			})
			expect(fetchStreams).not.toHaveBeenCalled()
		})

		it('lists recent VODs of visible channels only, newest first', async () => {
			const user = await userRowFactory.transient({ db }).create()
			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

			const hiddenChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date() })

			await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: user.id, channelId: hiddenChannel.id })

			db.insert(hiddenChannelsTable).values({ userId: user.id, channelId: hiddenChannel.id }).run()

			const older = await videoFactory.transient({ db }).create({
				channelId: channel.id,
				type: 'vod',
				publishedAt: new Date(Date.now() - 2 * 86_400_000),
			})

			const newer = await videoFactory.transient({ db }).create({
				channelId: channel.id,
				type: 'vod',
				publishedAt: new Date(Date.now() - 86_400_000),
			})

			await videoFactory.transient({ db }).create({
				channelId: hiddenChannel.id,
				type: 'vod',
				publishedAt: new Date(),
			})
			await videoFactory
				.transient({ db })
				.create({ channelId: channel.id, type: 'video', publishedAt: new Date() })
			await videoFactory.transient({ db }).create({
				channelId: channel.id,
				type: 'vod',
				publishedAt: new Date(Date.now() - 40 * 86_400_000),
			})

			const result = await fetchLiveVideos(user, db, mock().mockResolvedValue([]))

			expect(result.pastStreams.map(({ id }) => id)).toEqual([newer.id, older.id])
		})
	})
})
