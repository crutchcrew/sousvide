import { sleep } from 'bun'
import { afterEach, describe, expect, it, mock, setSystemTime, spyOn } from 'bun:test'

import * as upstream from '#/server/upstream'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { uploadFactory, videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { countLiveChannels, listLiveSubscriptionVideos } from './feed'

const { db } = createTestDb()

describe('countLiveChannels', () => {
	afterEach(() => {
		setSystemTime()
	})

	it('counts distinct channels with a confirmed live stream', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const twoStreams = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		const oneStream = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		const endedStream = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

		await Promise.all(
			[twoStreams, oneStream, endedStream].map(async ({ id }) => {
				const subscription = await subscriptionFactory
					.transient({ db })
					.create({ userId: user.id, channelId: id })

				return subscription
			}),
		)

		const streams = await Promise.all(
			[twoStreams, twoStreams, oneStream].map(async ({ id: channelId }) => {
				const video = await videoFactory.transient({ db }).create({ channelId, type: 'livestream' })

				return uploadFactory.build({ id: video.id, channelId, type: 'livestream' })
			}),
		)

		await videoFactory.transient({ db }).create({ channelId: endedStream.id, type: 'livestream' })

		// The ended channel's stream is no longer live upstream, so it drops out of the count.
		const fetchStreams = mock().mockResolvedValue(streams)

		expect(await countLiveChannels(user, db, fetchStreams)).toBe(2)
	})

	it('drops ended streams while only RSS is down, and never lists one that is gone', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

		const stored = { channelId: channel.id, type: 'livestream' as const }
		const live = await videoFactory.transient({ db }).create(stored)
		await videoFactory.transient({ db }).create(stored)
		await videoFactory.transient({ db }).create({ ...stored, unavailable: true })
		const fetchStreams = mock().mockResolvedValue([uploadFactory.build({ ...stored, id: live.id })])

		const rssDown = spyOn(upstream, 'isYoutubeDegraded').mockReturnValue(true)
		const confirmed = await listLiveSubscriptionVideos(user, db, fetchStreams)
		expect(confirmed.map(({ id }) => id)).toEqual([live.id])

		const browseDown = spyOn(upstream, 'isBrowseDegraded').mockReturnValue(true)
		expect(await listLiveSubscriptionVideos(user, db, fetchStreams)).toHaveLength(2)
		rssDown.mockRestore()
		browseDown.mockRestore()
	})

	it('is zero without subscriptions and does not ask YouTube', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const fetchStreams = mock().mockResolvedValue([])

		expect(await countLiveChannels(user, db, fetchStreams)).toBe(0)
		expect(fetchStreams).not.toHaveBeenCalled()
	})

	it('serves a repeat call within a minute from memory, then recounts', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

		const live = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, type: 'livestream' })

		const fetchStreams = mock().mockResolvedValue([
			uploadFactory.build({ id: live.id, channelId: channel.id, type: 'livestream' }),
		])

		const start = Date.now()
		setSystemTime(start)

		expect(await countLiveChannels(user, db, fetchStreams)).toBe(1)
		setSystemTime(start + 59_000)
		expect(await countLiveChannels(user, db, fetchStreams)).toBe(1)
		expect(fetchStreams).toHaveBeenCalledTimes(1)

		// Past the TTL a call still answers at once (stale) and starts one background recount.
		setSystemTime(start + 61_000)
		fetchStreams.mockResolvedValue([])
		expect(await countLiveChannels(user, db, fetchStreams)).toBe(1)
		await sleep(10)
		expect(fetchStreams).toHaveBeenCalledTimes(2)
		expect(await countLiveChannels(user, db, fetchStreams)).toBe(0)
	})

	it('takes the count from a Live page list computed within the minute', async () => {
		const user = await userRowFactory.transient({ db }).create()

		const channels = await Promise.all(
			[1, 2].map(async () => {
				const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
				await subscriptionFactory
					.transient({ db })
					.create({ userId: user.id, channelId: channel.id })

				return channel
			}),
		)

		const streams = await Promise.all(
			channels.map(async ({ id: channelId }) => {
				const video = await videoFactory.transient({ db }).create({ channelId, type: 'livestream' })

				return uploadFactory.build({ id: video.id, channelId, type: 'livestream' })
			}),
		)

		const fetchStreams = mock().mockResolvedValue(streams)

		expect(await countLiveChannels(user, db, fetchStreams)).toBe(2)

		// One stream ends upstream; the Live page confirms it and the badge's memo follows.
		fetchStreams.mockClear()
		fetchStreams.mockResolvedValue(streams.filter((stream) => stream.channelId === channels[0].id))

		expect(await listLiveSubscriptionVideos(user, db, fetchStreams)).toHaveLength(1)

		const confirmations = fetchStreams.mock.calls.length
		expect(await countLiveChannels(user, db, fetchStreams)).toBe(1)
		expect(fetchStreams).toHaveBeenCalledTimes(confirmations)
	})

	it('counts each user separately', async () => {
		const liveUser = await userRowFactory.transient({ db }).create()
		const otherUser = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

		await subscriptionFactory
			.transient({ db })
			.create({ userId: liveUser.id, channelId: channel.id })

		const live = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, type: 'livestream' })

		const fetchStreams = mock().mockResolvedValue([
			uploadFactory.build({ id: live.id, channelId: channel.id, type: 'livestream' }),
		])

		expect(await countLiveChannels(liveUser, db, fetchStreams)).toBe(1)
		expect(await countLiveChannels(otherUser, db, fetchStreams)).toBe(0)
	})
})
