import { beforeEach, describe, expect, it, mock } from 'bun:test'

import { hiddenChannelsTable } from '#/server/db/schema/feed'
import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { channelFactory } from '#tests/factories/channel'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { fetchLiveVideos, fetchSubscriptionVideos, listSubscriptionVideos } from './feed'

const { db } = createTestDb()

describe('subscription videos with Hide watched', () => {
	const since = new Date(0)

	let user: Awaited<ReturnType<typeof userRowFactory.create>>
	let channel: Awaited<ReturnType<typeof channelFactory.create>>

	/* Each test gets an account with the filter on, its built-in playlists (history rows belong to one) and one subscribed channel. */
	beforeEach(async () => {
		user = await userRowFactory
			.transient({ db })
			.create({ preferences: { ...DEFAULT_PREFERENCES, hideWatched: true } })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()
		channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })
	})

	it('hides videos at 80% or more and keeps those below, unwatched ones included', async () => {
		const [, almostVideo, startedVideo] = await Promise.all(
			[80, 79, 0].map(async (progress, index) => {
				const video = await videoFactory.transient({ db }).create({
					channelId: channel.id,
					publishedAt: new Date(10_000 - index),
					duration: 100,
				})

				await playlistVideoFactory.transient({ db }).create({
					playlistId: systemPlaylistId(user.id, 'history'),
					videoId: video.id,
					progress,
				})

				return video
			}),
		)

		const unwatchedVideo = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, publishedAt: new Date(5000), duration: 100 })

		const { videos } = await listSubscriptionVideos(user, { since, hideWatched: true }, db)

		expect(videos.map(({ id }) => id)).toEqual([almostVideo.id, startedVideo.id, unwatchedVideo.id])
	})

	it('hides a legacy null progress and an unknown or zero duration', async () => {
		const videosInHistory = await Promise.all(
			[
				{ progress: null, duration: 100 },
				{ progress: 10, duration: null },
				{ progress: 10, duration: 0 },
				{ progress: 10, duration: 100 },
			].map(async ({ progress, duration }, index) => {
				const video = await videoFactory.transient({ db }).create({
					channelId: channel.id,
					publishedAt: new Date(10_000 - index),
					duration,
				})

				await playlistVideoFactory.transient({ db }).create({
					playlistId: systemPlaylistId(user.id, 'history'),
					videoId: video.id,
					progress,
				})

				return video
			}),
		)

		const { videos } = await listSubscriptionVideos(user, { since, hideWatched: true }, db)

		expect(videos.map(({ id }) => id)).toEqual([videosInHistory[3].id])
	})

	it('treats every history row as watched when positions are not saved', async () => {
		const historyVideo = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, publishedAt: new Date(10_000), duration: 100 })

		await playlistVideoFactory.transient({ db }).create({
			playlistId: systemPlaylistId(user.id, 'history'),
			videoId: historyVideo.id,
			progress: 10,
		})

		const unwatchedVideo = await videoFactory
			.transient({ db })
			.create({ channelId: channel.id, publishedAt: new Date(5000), duration: 100 })

		const { videos } = await listSubscriptionVideos(
			{ ...user, preferences: { ...user.preferences, savePlayerPosition: false } },
			{ since, hideWatched: true },
			db,
		)

		expect(videos.map(({ id }) => id)).toEqual([unwatchedVideo.id])
	})

	it('leaves the list unchanged when the filter is off', async () => {
		const watchedVideos = await Promise.all(
			[100, 10].map(async (progress, index) => {
				const video = await videoFactory.transient({ db }).create({
					channelId: channel.id,
					publishedAt: new Date(10_000 - index),
					duration: 100,
				})

				await playlistVideoFactory.transient({ db }).create({
					playlistId: systemPlaylistId(user.id, 'history'),
					videoId: video.id,
					progress,
				})

				return video
			}),
		)

		const { videos } = await listSubscriptionVideos(user, { since }, db)

		expect(videos.map(({ id }) => id)).toEqual(watchedVideos.map(({ id }) => id))
	})

	it('still fills the page when watched videos would have taken its slots', async () => {
		await Promise.all(
			[0, 1, 2].map(async (index) => {
				const video = await videoFactory.transient({ db }).create({
					channelId: channel.id,
					publishedAt: new Date(10_000 - index),
					duration: 100,
				})

				await playlistVideoFactory.transient({ db }).create({
					playlistId: systemPlaylistId(user.id, 'history'),
					videoId: video.id,
					progress: 100,
				})
			}),
		)

		const unwatchedVideos = await videoFactory.transient({ db }).createList(2, {
			channelId: channel.id,
			publishedAt: new Date(1000),
			duration: 100,
		})

		const { videos, nextCursor } = await listSubscriptionVideos(
			user,
			{ since, hideWatched: true, limit: 2 },
			db,
		)

		expect({ ids: videos.map(({ id }) => id).toSorted(), nextCursor }).toEqual({
			ids: unwatchedVideos.map(({ id }) => id).toSorted(),
			nextCursor: null,
		})
	})

	it('filters the latest and hidden lists and flags emptied ones as caught up', async () => {
		const hiddenChannel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

		await subscriptionFactory
			.transient({ db })
			.create({ userId: user.id, channelId: hiddenChannel.id })
		db.insert(hiddenChannelsTable).values({ userId: user.id, channelId: hiddenChannel.id }).run()

		await Promise.all(
			[channel, hiddenChannel].map(async ({ id }) => {
				const video = await videoFactory
					.transient({ db })
					.create({ channelId: id, publishedAt: new Date(), duration: 100 })

				await playlistVideoFactory.transient({ db }).create({
					playlistId: systemPlaylistId(user.id, 'history'),
					videoId: video.id,
					progress: 100,
				})

				return video
			}),
		)

		const result = await fetchSubscriptionVideos(user, db)

		expect({
			latest: result.latestVideos.map(({ id }) => id),
			hidden: result.hiddenVideos.map(({ id }) => id),
			caughtUp: result.caughtUp,
		}).toEqual({
			latest: [],
			hidden: [],
			caughtUp: { latest: true, hidden: true },
		})
	})

	it('filters past streams and flags an emptied list as caught up', async () => {
		const watchedVod = await videoFactory.transient({ db }).create({
			channelId: channel.id,
			type: 'vod',
			publishedAt: new Date(),
			duration: 100,
		})

		await playlistVideoFactory.transient({ db }).create({
			playlistId: systemPlaylistId(user.id, 'history'),
			videoId: watchedVod.id,
			progress: 100,
		})

		const fetchStreams = mock().mockResolvedValue([])

		expect(await fetchLiveVideos(user, db, fetchStreams)).toEqual({
			liveVideos: [],
			pastStreams: [],
			caughtUp: true,
		})

		const keptVod = await videoFactory.transient({ db }).create({
			channelId: channel.id,
			type: 'vod',
			publishedAt: new Date(),
			duration: 100,
		})

		const result = await fetchLiveVideos(user, db, fetchStreams)

		expect({ ids: result.pastStreams.map(({ id }) => id), caughtUp: result.caughtUp }).toEqual({
			ids: [keptVod.id],
			caughtUp: false,
		})
	})
})
