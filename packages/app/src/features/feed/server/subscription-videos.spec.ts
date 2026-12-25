import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { eq } from 'drizzle-orm'

import { hiddenChannelsTable, hiddenVideosTable } from '#/server/db/schema/feed'
import { videosTable } from '#/server/db/schema/youtube'
import * as upstream from '#/server/upstream'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { uploadFactory, videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { fetchLiveVideos, fetchSubscriptionVideos } from './feed'

const { sqlite, db } = createTestDb()

/** The `hidden: 'only'` query keeps rows with an `exists` on hidden channels; the other tabs use `not exists`. */
// oxlint-disable-next-line eslint/require-unicode-regexp
const HIDDEN_ONLY_SCAN = /from "videos".*(?<!not )exists \(select 1 from "hidden_channels"/s

describe('subscription videos', () => {
	afterEach(() => {
		mock.restore()
	})

	it('confirms only live channels, persists ended streams and sorts DB cards by start', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const liveChannel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		const endedChannel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

		const uploadsChannel = await channelFactory
			.transient({ db })
			.create({ refreshedAt: new Date() })

		await subscriptionFactory
			.transient({ db })
			.create({ userId: user.id, channelId: liveChannel.id })
		await subscriptionFactory
			.transient({ db })
			.create({ userId: user.id, channelId: endedChannel.id })
		await subscriptionFactory
			.transient({ db })
			.create({ userId: user.id, channelId: uploadsChannel.id })

		const newest = await videoFactory.transient({ db }).create({
			channelId: liveChannel.id,
			type: 'livestream',
			startedAt: new Date(3000),
		})

		const older = await videoFactory.transient({ db }).create({
			channelId: liveChannel.id,
			type: 'livestream',
			startedAt: new Date(1000),
		})

		const unknownStart = await videoFactory.transient({ db }).create({
			channelId: liveChannel.id,
			type: 'livestream',
			startedAt: null,
		})

		const ended = await videoFactory.transient({ db }).create({
			channelId: endedChannel.id,
			type: 'livestream',
			startedAt: new Date(2000),
		})

		await videoFactory.transient({ db }).create({ channelId: uploadsChannel.id })

		const fetchStreams = mock()
			.mockResolvedValueOnce(
				[newest, older, unknownStart].map((video) =>
					uploadFactory.build({
						id: video.id,
						channelId: liveChannel.id,
						type: 'livestream',
					}),
				),
			)
			.mockResolvedValueOnce([
				uploadFactory.build({
					id: ended.id,
					channelId: endedChannel.id,
					type: 'vod',
					uploadedAt: Date.now(),
				}),
			])

		const result = await fetchLiveVideos(user, db, fetchStreams)

		expect(result.liveVideos.map(({ id, startedAt }) => ({ id, startedAt }))).toEqual([
			{ id: newest.id, startedAt: 3000 },
			{ id: older.id, startedAt: 1000 },
			{ id: unknownStart.id, startedAt: null },
		])
		expect(fetchStreams.mock.calls).toEqual([
			[liveChannel.id, db],
			[endedChannel.id, db],
		])
		expect(db.select().from(videosTable).where(eq(videosTable.id, ended.id)).get()).toMatchObject({
			type: 'vod',
		})
		expect(result.pastStreams.map(({ id }) => id)).toContain(ended.id)
	})

	it('leaves out the unlisted first copy of a video its channel uploaded again', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

		const copy = { channelId: channel.id, title: 'Same video', updatedAt: new Date() }
		await videoFactory
			.transient({ db })
			.create({ ...copy, unlisted: true, publishedAt: new Date(Date.now() - 7_200_000) })

		const reupload = await videoFactory
			.transient({ db })
			.create({ ...copy, publishedAt: new Date(Date.now() - 3_600_000) })

		const result = await fetchSubscriptionVideos(user, db)

		expect(result.latestVideos.map(({ id }) => id)).toEqual([reupload.id])
	})

	it('excludes scheduled and hidden streams before confirming channels', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		const hiddenChannel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })
		await subscriptionFactory
			.transient({ db })
			.create({ userId: user.id, channelId: hiddenChannel.id })
		await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, type: 'livestream', scheduledAt: new Date() })

		const hiddenVideo = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, type: 'livestream' })

		await videoFactory.transient({ db }).create({ channelId: hiddenChannel.id, type: 'livestream' })
		db.insert(hiddenVideosTable).values({ userId: user.id, videoId: hiddenVideo.id }).run()
		db.insert(hiddenChannelsTable).values({ userId: user.id, channelId: hiddenChannel.id }).run()
		const fetchStreams = mock().mockResolvedValue([])

		const result = await fetchLiveVideos(user, db, fetchStreams)
		expect(result.liveVideos).toEqual([])
		expect(fetchStreams).not.toHaveBeenCalled()
	})

	it('keeps DB cards when confirmation fails or YouTube is degraded', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

		const live = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, type: 'livestream' })

		const warn = spyOn(invariant, 'warn').mockReturnValue()
		const failing = mock().mockRejectedValue(new Error('Offline'))

		const failedResult = await fetchLiveVideos(user, db, failing)
		expect(failedResult.liveVideos).toMatchObject([{ id: live.id }])
		expect(warn).toHaveBeenCalledTimes(1)
		spyOn(upstream, 'isYoutubeDegraded').mockReturnValue(true)
		const fetchStreams = mock().mockResolvedValue([])
		const degradedResult = await fetchLiveVideos(user, db, fetchStreams)
		expect(degradedResult.liveVideos).toMatchObject([{ id: live.id }])
		expect(fetchStreams).not.toHaveBeenCalled()
	})

	describe('skipped scans', () => {
		it('does not scan for live streams or list VODs on the subscriptions page', async () => {
			const user = await userRowFactory.transient({ db }).create()
			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
			await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })
			await videoFactory.transient({ db }).create({ channelId: channel.id, type: 'livestream' })

			await videoFactory
				.transient({ db })
				.create({ channelId: channel.id, type: 'vod', publishedAt: new Date() })

			const query = spyOn(sqlite, 'query')

			const result = await fetchSubscriptionVideos(user, db)

			expect(result).toEqual({
				latestVideos: [],
				hiddenVideos: [],
				caughtUp: { latest: false, hidden: false },
			})
			expect(query.mock.calls.filter(([sql]) => sql.includes("'livestream'"))).toEqual([])
			query.mockRestore()
		})

		it('skips the live scan when every subscribed channel is known never to stream', async () => {
			const user = await userRowFactory.transient({ db }).create()

			const channel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date(), hasStreams: false })

			await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })
			await videoFactory.transient({ db }).create({ channelId: channel.id, type: 'livestream' })
			const query = spyOn(sqlite, 'query')
			const fetchStreams = mock().mockResolvedValue([])

			const result = await fetchLiveVideos(user, db, fetchStreams)

			expect(result.liveVideos).toEqual([])
			expect(fetchStreams).not.toHaveBeenCalled()
			expect(query.mock.calls.filter(([sql]) => sql.includes("'livestream'"))).toEqual([])
			query.mockRestore()
		})

		it('still scans for live videos when a subscribed channel may stream', async () => {
			const user = await userRowFactory.transient({ db }).create()

			const quietChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date(), hasStreams: false })

			const unknownChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date(), hasStreams: null })

			await subscriptionFactory
				.transient({ db })
				.create({ userId: user.id, channelId: quietChannel.id })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: user.id, channelId: unknownChannel.id })

			const live = await videoFactory
				.transient({ db })
				.create({ channelId: unknownChannel.id, type: 'livestream' })

			const fetchStreams = mock().mockResolvedValue([
				uploadFactory.build({ id: live.id, channelId: unknownChannel.id, type: 'livestream' }),
			])

			const result = await fetchLiveVideos(user, db, fetchStreams)

			expect(result.liveVideos.map(({ id }) => id)).toEqual([live.id])
			expect(fetchStreams).toHaveBeenCalledTimes(1)
		})

		it('skips the hidden-only scan when the user hides no channel', async () => {
			const user = await userRowFactory.transient({ db }).create()
			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
			await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })
			const query = spyOn(sqlite, 'query')

			const result = await fetchSubscriptionVideos(user, db)

			expect(result.hiddenVideos).toEqual([])
			expect(result.caughtUp.hidden).toBe(false)
			expect(query.mock.calls.filter(([sql]) => HIDDEN_ONLY_SCAN.test(sql))).toEqual([])
			query.mockRestore()
		})

		it('runs the hidden-only scan once the user hides a channel', async () => {
			const user = await userRowFactory.transient({ db }).create()
			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
			await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

			const hidden = await videoFactory.transient({ db }).create({
				channelId: channel.id,
				publishedAt: new Date(),
				updatedAt: new Date(),
			})

			db.insert(hiddenChannelsTable).values({ userId: user.id, channelId: channel.id }).run()

			const result = await fetchSubscriptionVideos(user, db)

			expect(result.hiddenVideos.map(({ id }) => id)).toEqual([hidden.id])
		})
	})
})
