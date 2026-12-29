// oxlint-disable eslint/max-lines

import { randomUUIDv7 } from 'bun'
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	setSystemTime,
	spyOn,
} from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { eq } from 'drizzle-orm'

import { clearAislistCache } from '#/server/aislist'
import { getChannelsInfo } from '#/server/channel'
import { feedRecommendationPoolsTable, feedRecommendationsTable } from '#/server/db/schema/feed'
import {
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'
import { upsertVideo } from '#/server/library'
import * as upstream from '#/server/upstream'
import type { RelatedVideo } from '#/server/video'
import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { channelFactory } from '#tests/factories/channel'
import { feedCardFactory } from '#tests/factories/feed-card'
import { playlistFactory } from '#tests/factories/playlist'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import {
	libraryVideoInfoFactory,
	relatedVideoFactory,
	uploadFactory,
	videoFactory,
} from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import {
	applyLikeSeedBonus,
	channelMedianViews,
	diversify,
	ensureChannelsSeeded,
	excludeWatched,
	fetchFeed,
	fetchFeedFull,
	fillLastRow,
	invalidateRecommendationPool,
	isFeedEligible,
	isSubscriptionsEligible,
	listSubscriptionVideos,
	pickSeeds,
	publishRecommendationPool,
	recommendationPoolSignature,
	relativeScore,
	resetFeedPoolsForTests,
	rotateSeeds,
	setCurrentSubscriptionSignature,
	settleRecommendationBuilds,
	subscriptionVideosQuery,
	weightedSample,
} from './feed'
import * as metrics from './metrics'

const { sqlite, db } = createTestDb()

/** Adds a history row directly (the library feature's `recordWatch` isn't importable here). */
function recordWatch(user: { id: string }, videoId: string, database: typeof db) {
	const now = Date.now()
	database
		.insert(playlistVideosTable)
		.values({
			playlistId: systemPlaylistId(user.id, 'history'),
			videoId,
			// The feed never reads the order of history.
			rank: 'a0',
			addedAt: new Date(now),
		})
		.run()
}

const DAY = 86_400_000

function storedRecommendations(userId: string) {
	return db
		.select({ videoId: feedRecommendationsTable.videoId })
		.from(feedRecommendationsTable)
		.where(eq(feedRecommendationsTable.userId, userId))
		.all()
}

async function noRelated(): Promise<RelatedVideo[]> {
	return []
}

async function failedLookup(): Promise<RelatedVideo[]> {
	throw new Error('upstream outage')
}

/** Signs up a user with `videosEach` recent videos on each of `count` channels, and returns their ids. */
async function subscribe(
	count: number,
	videosEach = 1,
): Promise<{ user: Awaited<ReturnType<typeof userRowFactory.create>>; videoIds: string[] }> {
	const now = Date.now()
	const user = await userRowFactory.transient({ db }).create()
	const channels = await channelFactory.transient({ db }).createList(count)

	const videoIds = await Promise.all(
		channels.map(async ({ id }) => {
			await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: id })

			const videos = await videoFactory.transient({ db }).createList(videosEach, {
				channelId: id,
				views: 1000,
				publishedAt: new Date(now - DAY),
				updatedAt: new Date(now),
			})

			return videos.map((video) => video.id)
		}),
	)

	return { user, videoIds: videoIds.flat() }
}

/** The videos one pool build looked up. */
async function lookedUp(user: Parameters<typeof fetchFeedFull>[0]): Promise<string[]> {
	const seeds: string[] = []
	invalidateRecommendationPool(user.id, db)
	await fetchFeedFull(user, db, async (videoId) => {
		seeds.push(videoId)

		return []
	})
	await settleRecommendationBuilds(user.id)

	return seeds
}

describe('feed', () => {
	// ---------------------------------------------------------------------------
	// Helpers
	// ---------------------------------------------------------------------------

	// ---------------------------------------------------------------------------
	// isSubscriptionsEligible (subscriptions page: type === 'video' only)
	// ---------------------------------------------------------------------------

	describe('isSubscriptionsEligible', () => {
		it('video is eligible', () => {
			expect(isSubscriptionsEligible(uploadFactory.build({ type: 'video' }))).toBe(true)
		})
		it('short is excluded', () => {
			expect(isSubscriptionsEligible(uploadFactory.build({ type: 'short' }))).toBe(false)
		})
		it('livestream is excluded', () => {
			expect(isSubscriptionsEligible(uploadFactory.build({ type: 'livestream' }))).toBe(false)
		})
		it('vod is excluded (subscriptions shows only regular uploads)', () => {
			expect(isSubscriptionsEligible(uploadFactory.build({ type: 'vod' }))).toBe(false)
		})
		it('station is excluded', () => {
			expect(isSubscriptionsEligible(uploadFactory.build({ type: 'station' }))).toBe(false)
		})
	})

	// ---------------------------------------------------------------------------
	// isFeedEligible (home feed + recommendation seeds: video | vod)
	// ---------------------------------------------------------------------------

	describe('isFeedEligible', () => {
		it('video is eligible', () => {
			expect(isFeedEligible(uploadFactory.build({ type: 'video' }))).toBe(true)
		})
		it('vod is eligible', () => {
			expect(isFeedEligible(uploadFactory.build({ type: 'vod' }))).toBe(true)
		})
		it('short is excluded', () => {
			expect(isFeedEligible(uploadFactory.build({ type: 'short' }))).toBe(false)
		})
		it('livestream is excluded', () => {
			expect(isFeedEligible(uploadFactory.build({ type: 'livestream' }))).toBe(false)
		})
		it('station is excluded', () => {
			expect(isFeedEligible(uploadFactory.build({ type: 'station' }))).toBe(false)
		})
	})

	// ---------------------------------------------------------------------------
	// DB helpers
	// ---------------------------------------------------------------------------

	describe('home feed ranking and diversity', () => {
		it('discards a recommendation build completed after subscriptions changed', async () => {
			const userId = 'pending-rec-user'
			setCurrentSubscriptionSignature(userId, 'before')
			let resolveBuild!: (videos: never[]) => void

			// oxlint-disable-next-line eslint/no-promise-executor-return, typescript/strict-void-return
			const pending = new Promise<never[]>((resolve) => (resolveBuild = resolve)).then((videos) => {
				publishRecommendationPool(userId, 'before', videos, db)
			})

			setCurrentSubscriptionSignature(userId, 'after')
			resolveBuild([])
			await pending
			expect(recommendationPoolSignature(userId)).toBeUndefined()
			expect(
				db
					.select()
					.from(feedRecommendationPoolsTable)
					.where(eq(feedRecommendationPoolsTable.userId, userId))
					.get(),
			).toBeUndefined()
		})

		it('ranks a small channel 10x breakout above a big channel median upload', () => {
			const smallChannelVideo = feedCardFactory.build({
				title: 'Small channel video',
				views: 1000,
				publishedAt: Date.now(),
			})

			const bigChannelVideo = feedCardFactory.build({
				title: 'Big channel video',
				views: 1000,
				publishedAt: Date.now(),
			})

			expect(relativeScore(smallChannelVideo, 100)).toBeGreaterThan(
				relativeScore(bigChannelVideo, 1000),
			)
		})

		it('limits every channel to two entries in the first 24', () => {
			const items = feedCardFactory
				.transient({ channelId: (sequence) => `channel-${Math.floor(((sequence - 1) % 24) / 3)}` })
				.buildList(24)

			const result = diversify(items)
			const counts = new Map<string, number>()

			for (const testVideo of result) {
				// oxlint-disable-next-line typescript/no-non-null-assertion
				counts.set(testVideo.channel.id!, (counts.get(testVideo.channel.id!) ?? 0) + 1)
			}

			expect([...counts.values()].every((count) => count <= 2)).toBe(true)
		})

		it('chooses subscription seeds by channel-relative score', () => {
			const smallChannelVideo = feedCardFactory.build({
				title: 'Small channel video',
				views: 1000,
				publishedAt: Date.now(),
			})

			const bigChannelVideo = feedCardFactory.build({
				title: 'Big channel video',
				views: 1000,
				publishedAt: Date.now(),
			})

			const chosen = pickSeeds([
				{ video: smallChannelVideo, score: relativeScore(smallChannelVideo, 100) },
				{ video: bigChannelVideo, score: relativeScore(bigChannelVideo, 1000) },
			])

			expect(chosen[0]?.id).toBe(smallChannelVideo.id)
		})

		it('removes videos watched since recommendations were cached', () => {
			const watchedVideo = feedCardFactory.build({ title: 'Watched video' })
			const unwatchedVideo = feedCardFactory.build({ title: 'Unwatched video' })

			const recommendations = [
				{ video: watchedVideo, score: 1 },
				{ video: unwatchedVideo, score: 1 },
			]

			expect(
				excludeWatched(recommendations, new Set([watchedVideo.id])).map(({ video }) => video.id),
			).toEqual([unwatchedVideo.id])
		})

		it('applies a like-seed bonus based on liked-seed hits', () => {
			expect(applyLikeSeedBonus(10, 1)).toBe(11)
			expect(applyLikeSeedBonus(10, 0)).toBe(10)
		})
	})

	describe('persisted recommendation pools', () => {
		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>
		let subscribedChannel: ReturnType<typeof channelFactory.build>
		let recommendedCard: ReturnType<typeof feedCardFactory.build>
		let pending = Promise.withResolvers<RelatedVideo[]>()

		const related = {
			async fetchRelated(): Promise<RelatedVideo[]> {
				await pending.promise

				return []
			},
		}

		const fetchRelated = spyOn(related, 'fetchRelated')

		beforeEach(async () => {
			resetFeedPoolsForTests()
			fetchRelated.mockClear()
			pending = Promise.withResolvers<RelatedVideo[]>()
			testUser = await userRowFactory.transient({ db }).create()
			subscribedChannel = await channelFactory.transient({ db }).create()
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: subscribedChannel.id })
			await videoFactory.transient({ db }).create({
				channelId: subscribedChannel.id,
				publishedAt: new Date(Date.now() - DAY),
				views: 5000,
				updatedAt: new Date(),
			})
			const recommendedChannel = channelFactory.build({ title: 'Unsubscribed creator' })
			recommendedCard = feedCardFactory.build({
				id: `rec${testUser.id.slice(-8)}`,
				title: 'Stored recommendation',
				views: 43_210,
				duration: 123,
				publishedAt: Date.now() - 2 * DAY,
				channel: {
					id: recommendedChannel.id,
					displayName: recommendedChannel.title,
					handle: 'storedcreator',
					avatarUrl: '/img/usr/stored-avatar=s88-c-k-c0x00ffffff-no-rj',
				},
			})
			setCurrentSubscriptionSignature(testUser.id, subscribedChannel.id)
			publishRecommendationPool(
				testUser.id,
				subscribedChannel.id,
				[{ video: recommendedCard, score: 3.5 }],
				db,
			)
		})

		afterEach(() => {
			/* Invalidate pending publications before unblocking their fetches. */
			resetFeedPoolsForTests()
			pending.resolve([])
		})

		it('persists the pool, scores, video and unsubscribed channel metadata', () => {
			const pool = db
				.select()
				.from(feedRecommendationPoolsTable)
				.where(eq(feedRecommendationPoolsTable.userId, testUser.id))
				.get()

			expect(pool).toMatchObject({ userId: testUser.id, signature: subscribedChannel.id })
			expect(pool?.builtAt).toBeInstanceOf(Date)
			expect(
				db
					.select()
					.from(feedRecommendationsTable)
					.where(eq(feedRecommendationsTable.userId, testUser.id))
					.all(),
			).toEqual([{ userId: testUser.id, videoId: recommendedCard.id, score: 3.5 }])
			expect(
				db.select().from(videosTable).where(eq(videosTable.id, recommendedCard.id)).get(),
			).toMatchObject({
				title: recommendedCard.title,
				channelId: recommendedCard.channel.id,
				views: recommendedCard.views,
				duration: recommendedCard.duration,
				publishedAt: new Date(recommendedCard.publishedAt ?? 0),
			})
			expect(
				db
					.select()
					.from(channelsTable)
					.where(eq(channelsTable.id, recommendedCard.channel.id ?? ''))
					.get(),
			).toMatchObject({
				title: recommendedCard.channel.displayName,
				handle: recommendedCard.channel.handle,
				avatarUrl: 'https://yt3.ggpht.com/stored-avatar=s88-c-k-c0x00ffffff-no-rj',
				refreshedAt: null,
			})
		})

		it('loads a cold pool without awaiting related videos and keeps the avatar intact', async () => {
			resetFeedPoolsForTests()
			const items = await fetchFeedFull(testUser, db, fetchRelated)

			expect(items).toContainEqual({
				source: 'recommendation',
				video: { ...recommendedCard, progress: null },
			})
			expect(fetchRelated).not.toHaveBeenCalled()
		})

		it('leaves a stored recommendation from an AiSList channel out of the feed', async () => {
			await aislistChannelRowFactory
				.transient({ db })
				.create({ channelId: recommendedCard.channel.id ?? '' })
			clearAislistCache()
			resetFeedPoolsForTests()
			const items = await fetchFeedFull(testUser, db, fetchRelated)

			expect(items.filter((item) => item.source === 'recommendation')).toEqual([])
		})

		it('keeps a stored recommendation from an AiSList channel for a user who opted out', async () => {
			await aislistChannelRowFactory
				.transient({ db })
				.create({ channelId: recommendedCard.channel.id ?? '' })
			clearAislistCache()
			resetFeedPoolsForTests()

			const optedOut = {
				...testUser,
				preferences: { ...testUser.preferences, hideAiChannels: false },
			}

			const items = await fetchFeedFull(optedOut, db, fetchRelated)

			expect(items).toContainEqual({
				source: 'recommendation',
				video: { ...recommendedCard, progress: null },
			})
		})

		it('keeps videos from a subscribed AiSList channel in the feed', async () => {
			await aislistChannelRowFactory.transient({ db }).create({ channelId: subscribedChannel.id })
			clearAislistCache()
			resetFeedPoolsForTests()
			const items = await fetchFeedFull(testUser, db, fetchRelated)

			const subscribed = items.filter((item) => item.source === 'subscription')

			expect(subscribed.map((item) => item.video.channel.id)).toContain(subscribedChannel.id)
			expect(items).toContainEqual({
				source: 'recommendation',
				video: { ...recommendedCard, progress: null },
			})
		})

		it('preserves known metadata on republish and replaces scores, including an empty build', () => {
			const exactDate = new Date(Date.now() - 9 * DAY)
			const refreshedAt = new Date(Date.now() - DAY)
			db.update(videosTable)
				.set({ publishedAt: exactDate })
				.where(eq(videosTable.id, recommendedCard.id))
				.run()
			db.update(channelsTable)
				.set({ refreshedAt })
				.where(eq(channelsTable.id, recommendedCard.channel.id ?? ''))
				.run()

			const sparseCard = feedCardFactory.build({
				...recommendedCard,
				channel: { ...recommendedCard.channel, handle: null, avatarUrl: null },
			})

			publishRecommendationPool(
				testUser.id,
				subscribedChannel.id,
				[{ video: sparseCard, score: 7 }],
				db,
			)
			expect(
				db.select().from(videosTable).where(eq(videosTable.id, recommendedCard.id)).get(),
			).toMatchObject({ publishedAt: exactDate })
			expect(
				db
					.select()
					.from(channelsTable)
					.where(eq(channelsTable.id, recommendedCard.channel.id ?? ''))
					.get(),
			).toMatchObject({
				handle: recommendedCard.channel.handle,
				avatarUrl: 'https://yt3.ggpht.com/stored-avatar=s88-c-k-c0x00ffffff-no-rj',
				refreshedAt,
			})
			expect(
				db
					.select()
					.from(feedRecommendationsTable)
					.where(eq(feedRecommendationsTable.userId, testUser.id))
					.all(),
			).toEqual([{ userId: testUser.id, videoId: recommendedCard.id, score: 7 }])
			publishRecommendationPool(testUser.id, subscribedChannel.id, [], db)
			expect(
				db
					.select()
					.from(feedRecommendationsTable)
					.where(eq(feedRecommendationsTable.userId, testUser.id))
					.all(),
			).toEqual([])
		})

		it('rolls back video metadata and pool replacement together when a write fails', () => {
			const changedCard = feedCardFactory.build({ ...recommendedCard, title: 'Uncommitted title' })

			/* Duplicate video ids force the final insert to fail after metadata and deletion writes. */
			expect(() => {
				publishRecommendationPool(
					testUser.id,
					subscribedChannel.id,
					[
						{ video: changedCard, score: 7 },
						{ video: changedCard, score: 8 },
					],
					db,
				)
			}).toThrow()
			expect(
				db.select().from(videosTable).where(eq(videosTable.id, recommendedCard.id)).get(),
			).toMatchObject({ title: recommendedCard.title })
			expect(
				db
					.select()
					.from(feedRecommendationsTable)
					.where(eq(feedRecommendationsTable.userId, testUser.id))
					.all(),
			).toEqual([{ userId: testUser.id, videoId: recommendedCard.id, score: 3.5 }])
		})

		it('serves a two-hour-old pool while starting a background rebuild', async () => {
			db.update(feedRecommendationPoolsTable)
				.set({ builtAt: new Date(Date.now() - 2 * 60 * 60_000) })
				.where(eq(feedRecommendationPoolsTable.userId, testUser.id))
				.run()
			resetFeedPoolsForTests()
			const items = await fetchFeedFull(testUser, db, fetchRelated)

			expect(items).toContainEqual({
				source: 'recommendation',
				video: { ...recommendedCard, progress: null },
			})
			expect(fetchRelated).toHaveBeenCalledTimes(1)
		})

		describe('when the rebuild of an expired pool', () => {
			const RETRY_MS = 5 * 60_000

			beforeEach(() => {
				db.update(feedRecommendationPoolsTable)
					.set({ builtAt: new Date(Date.now() - 2 * 60 * 60_000) })
					.where(eq(feedRecommendationPoolsTable.userId, testUser.id))
					.run()
				resetFeedPoolsForTests()
			})

			afterEach(() => {
				setSystemTime()
			})

			it('fails every lookup, keeps the saved pool and retries after a short delay', async () => {
				const lookup = mock(async (): Promise<RelatedVideo[]> => {
					throw new Error('upstream outage')
				})

				const start = Date.now()
				setSystemTime(new Date(start))
				await fetchFeedFull(testUser, db, lookup)
				await settleRecommendationBuilds(testUser.id)

				expect(lookup).toHaveBeenCalledTimes(1)
				expect(storedRecommendations(testUser.id)).toEqual([{ videoId: recommendedCard.id }])

				const duringOutage = await fetchFeedFull(testUser, db, lookup)

				expect(duringOutage).toContainEqual({
					source: 'recommendation',
					video: { ...recommendedCard, progress: null },
				})
				expect(lookup).toHaveBeenCalledTimes(1)

				setSystemTime(new Date(start + RETRY_MS + 1))
				lookup.mockImplementation(async () => [])
				await fetchFeedFull(testUser, db, lookup)
				await settleRecommendationBuilds(testUser.id)

				expect(lookup).toHaveBeenCalledTimes(2)
				expect(storedRecommendations(testUser.id)).toEqual([])
			})

			it('comes while the /next circuit is open, waits for it and keeps the saved pool', async () => {
				const lookup = mock(async (): Promise<RelatedVideo[]> => [])

				const states = spyOn(upstream, 'circuitStates').mockReturnValue({
					...upstream.circuitStates(),
					'innertube-next': 'open',
				})

				await fetchFeedFull(testUser, db, lookup)
				await settleRecommendationBuilds(testUser.id)
				states.mockRestore()

				expect(lookup).not.toHaveBeenCalled()
				expect(storedRecommendations(testUser.id)).toEqual([{ videoId: recommendedCard.id }])

				await fetchFeedFull(testUser, db, lookup)
				await settleRecommendationBuilds(testUser.id)

				expect(lookup).toHaveBeenCalledTimes(1)
			})

			it('succeeds with nothing related, it replaces the pool for the full hour', async () => {
				const lookup = mock(async (): Promise<RelatedVideo[]> => [])

				const start = Date.now()
				setSystemTime(new Date(start))
				await fetchFeedFull(testUser, db, lookup)
				await settleRecommendationBuilds(testUser.id)

				expect(storedRecommendations(testUser.id)).toEqual([])

				setSystemTime(new Date(start + RETRY_MS + 1))
				await fetchFeedFull(testUser, db, lookup)

				expect(lookup).toHaveBeenCalledTimes(1)
			})

			it('is cut short by an open circuit, keeps the saved pool despite a success', async () => {
				const secondSeed = await videoFactory.transient({ db }).create({
					channelId: subscribedChannel.id,
					publishedAt: new Date(Date.now() - 2 * DAY),
					views: 4000,
					updatedAt: new Date(),
				})

				const lookup = mock(async (videoId: string): Promise<RelatedVideo[]> => {
					if (videoId === secondSeed.id) {
						throw new upstream.CircuitOpenError('innertube-next')
					}

					return [relatedVideoFactory.build({ views: 10_000, uploadedAt: Date.now() - DAY })]
				})

				await fetchFeedFull(testUser, db, lookup)
				await settleRecommendationBuilds(testUser.id)

				expect(lookup).toHaveBeenCalledTimes(2)
				expect(storedRecommendations(testUser.id)).toEqual([{ videoId: recommendedCard.id }])
			})

			it('fails some lookups, it publishes the successes for the full hour', async () => {
				const secondSeed = await videoFactory.transient({ db }).create({
					channelId: subscribedChannel.id,
					publishedAt: new Date(Date.now() - 2 * DAY),
					views: 4000,
					updatedAt: new Date(),
				})

				const relatedVideo = relatedVideoFactory.build({
					views: 10_000,
					uploadedAt: Date.now() - DAY,
				})

				const lookup = mock(async (videoId: string): Promise<RelatedVideo[]> => {
					if (videoId === secondSeed.id) {
						throw new Error('upstream outage')
					}

					return [relatedVideo]
				})

				const start = Date.now()
				setSystemTime(new Date(start))
				await fetchFeedFull(testUser, db, lookup)
				await settleRecommendationBuilds(testUser.id)

				expect(lookup).toHaveBeenCalledTimes(2)
				expect(storedRecommendations(testUser.id)).toEqual([{ videoId: relatedVideo.id }])

				setSystemTime(new Date(start + RETRY_MS + 1))
				await fetchFeedFull(testUser, db, lookup)

				expect(lookup).toHaveBeenCalledTimes(2)
			})
		})

		it('ignores a stored pool after the subscription signature changes', async () => {
			db.update(feedRecommendationPoolsTable)
				.set({ signature: 'a different subscription set' })
				.where(eq(feedRecommendationPoolsTable.userId, testUser.id))
				.run()
			resetFeedPoolsForTests()
			const items = await fetchFeedFull(testUser, db, fetchRelated)

			expect(items.some((item) => item.source === 'recommendation')).toBe(false)
			expect(fetchRelated).toHaveBeenCalledTimes(1)
		})

		it('loads the remaining pool after a recommended video is pruned', async () => {
			const survivingCard = feedCardFactory.build({
				id: `sur${testUser.id.slice(-8)}`,
				channel: recommendedCard.channel,
			})

			publishRecommendationPool(
				testUser.id,
				subscribedChannel.id,
				[
					{ video: recommendedCard, score: 3.5 },
					{ video: survivingCard, score: 1 },
				],
				db,
			)
			db.delete(videosTable).where(eq(videosTable.id, recommendedCard.id)).run()
			resetFeedPoolsForTests()
			const items = await fetchFeedFull(testUser, db, fetchRelated)

			expect(items.filter((item) => item.source === 'recommendation')).toEqual([
				{ source: 'recommendation', video: { ...survivingCard, progress: null } },
			])
			expect(
				db
					.select({ videoId: feedRecommendationsTable.videoId })
					.from(feedRecommendationsTable)
					.where(eq(feedRecommendationsTable.userId, testUser.id))
					.all(),
			).toEqual([{ videoId: survivingCard.id }])
		})
	})

	describe('channelMedianViews', () => {
		it('uses only the latest 30 uploads for a channel', async () => {
			const testChannel = await channelFactory.transient({ db }).create({ title: 'Test channel' })
			await videoFactory
				.transient({
					db,
					attributes: (sequence) => {
						const index = (sequence - 1) % 31

						return {
							views: index === 0 ? 10_000 : 100 + index,
							publishedAt: new Date(Date.UTC(2026, 0, index + 1)),
						}
					},
				})
				.createList(31, { channelId: testChannel.id })
			const medians = await channelMedianViews([testChannel.id], db)
			expect(medians.get(testChannel.id)).toBe(115.5)
		})
	})

	// ---------------------------------------------------------------------------
	// listSubscriptionVideos: correctness (excludes membersOnly/unavailable/non-video, not-subscribed)
	// ---------------------------------------------------------------------------

	describe('listSubscriptionVideos', () => {
		let newestVideo: ReturnType<typeof videoFactory.build>
		let olderVideo: ReturnType<typeof videoFactory.build>
		let subscribedChannel: ReturnType<typeof channelFactory.build>
		let otherSubscribedChannel: ReturnType<typeof channelFactory.build>
		let unsubscribedChannel: ReturnType<typeof channelFactory.build>

		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>

		beforeAll(async () => {
			testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			const now = new Date()
			subscribedChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Subscribed channel', refreshedAt: now })
			otherSubscribedChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Other subscribed channel', refreshedAt: now })
			unsubscribedChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Unsubscribed channel', refreshedAt: now })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: subscribedChannel.id })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: otherSubscribedChannel.id })
			newestVideo = await videoFactory.transient({ db }).create({
				channelId: subscribedChannel.id,
				title: 'Newest video',
				publishedAt: new Date(now.getTime() - 1000),
				updatedAt: now,
			})
			olderVideo = await videoFactory.transient({ db }).create({
				channelId: otherSubscribedChannel.id,
				title: 'Older video',
				publishedAt: new Date(now.getTime() - 10_000),
				updatedAt: now,
			})
			await videoFactory.transient({ db }).create({
				channelId: subscribedChannel.id,
				title: 'Members-only video',
				membersOnly: true,
				publishedAt: new Date(now.getTime() - 500),
				updatedAt: now,
			})
			await videoFactory.transient({ db }).create({
				channelId: subscribedChannel.id,
				title: 'Unavailable video',
				unavailable: true,
				publishedAt: new Date(now.getTime() - 200),
				updatedAt: now,
			})
			await videoFactory.transient({ db }).create({
				channelId: subscribedChannel.id,
				title: 'Short video',
				type: 'short',
				publishedAt: new Date(now.getTime() - 100),
				updatedAt: now,
			})
			await videoFactory.transient({ db }).create({
				channelId: unsubscribedChannel.id,
				title: 'Non-subscription video',
				publishedAt: new Date(now.getTime() - 50),
				updatedAt: now,
			})
		})

		const FAR_SINCE = new Date(0)

		it('excludes membersOnly, unavailable, non-video types and non-subscribed channels; newest first', async () => {
			const { videos, nextCursor } = await listSubscriptionVideos(
				testUser,
				{ since: FAR_SINCE },
				db,
			)

			expect(videos.map((v) => v.id)).toEqual([newestVideo.id, olderVideo.id])
			expect(nextCursor).toBeNull()
		})

		it('paginates with a keyset cursor', async () => {
			const first = await listSubscriptionVideos(testUser, { since: FAR_SINCE, limit: 1 }, db)
			expect(first.videos.map((v) => v.id)).toEqual([newestVideo.id])
			expect(first.nextCursor).not.toBeNull()

			const second = await listSubscriptionVideos(
				testUser,
				// oxlint-disable-next-line typescript/no-non-null-assertion
				{ since: FAR_SINCE, limit: 1, cursor: first.nextCursor! },
				db,
			)

			expect(second.videos.map((v) => v.id)).toEqual([olderVideo.id])
			expect(second.nextCursor).toBeNull()
		})

		it('a lockup-sourced approximate date appears in a since-filtered page; a later exact RSS date replaces it', async () => {
			const approxDate = new Date(Date.now() - 2 * DAY)

			const datedVideo = libraryVideoInfoFactory.build({
				id: videoFactory.build().id,
				title: 'Dated video',
				channelId: subscribedChannel.id,
				publishedAt: approxDate,
				dateExact: false,
			})

			upsertVideo(datedVideo, db)

			const since = new Date(Date.now() - 30 * DAY)
			const page = await listSubscriptionVideos(testUser, { since, limit: 100 }, db)
			expect(page.videos.map((v) => v.id)).toContain(datedVideo.id)

			const exactDate = new Date(Date.now() - DAY)
			upsertVideo(
				libraryVideoInfoFactory.params(datedVideo).build({
					publishedAt: exactDate,
					dateExact: true,
				}),
				db,
			)

			const row = db
				.select({ publishedAt: videosTable.publishedAt })
				.from(videosTable)
				.where(eq(videosTable.id, datedVideo.id))
				.get()

			expect(row?.publishedAt?.getTime()).toBe(exactDate.getTime())
		})
	})

	describe('home feed candidate pool size', () => {
		it('allows the home pool to exceed the pagination cap', async () => {
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			const testChannel = await channelFactory.transient({ db }).create({ title: 'Test channel' })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: testChannel.id })
			await videoFactory
				.transient({
					db,
					attributes: (sequence) => ({
						publishedAt: new Date(Date.UTC(2026, 0, ((sequence - 1) % 105) + 1)),
					}),
				})
				.createList(105, { channelId: testChannel.id })

			const page = await listSubscriptionVideos(
				testUser,
				{ since: new Date(0), limit: 500, candidatePool: true },
				db,
			)

			const cappedPage = await listSubscriptionVideos(
				testUser,
				{ since: new Date(0), limit: 500 },
				db,
			)

			expect(page.videos).toHaveLength(105)
			expect(cappedPage.videos).toHaveLength(100)
		})
	})

	// ---------------------------------------------------------------------------
	// ensureChannelsSeeded: fetch only never-refreshed channels
	// ---------------------------------------------------------------------------

	describe('ensureChannelsSeeded', () => {
		let testChannel: ReturnType<typeof channelFactory.build>

		beforeAll(async () => {
			testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date() })
			// UCneverseen0000000000001 intentionally has no row at all.
		})

		it('fetches only missing/never-refreshed channels, not already-refreshed ones', async () => {
			const calls: string[] = []
			await ensureChannelsSeeded([testChannel.id, 'UCneverseen0000000000001'], db, async (id) => {
				calls.push(id)
			})
			expect(calls).toEqual(['UCneverseen0000000000001'])
		})

		it('skips the channels not yet started once the signal aborts', async () => {
			const controller = new AbortController()
			const calls: string[] = []

			const ids = Array.from(
				{ length: 12 },
				(_, index) => `UCcancelled${`${index}`.padStart(12, '0')}`,
			)

			await ensureChannelsSeeded(
				ids,
				db,
				async (id) => {
					calls.push(id)
					controller.abort()
				},
				undefined,
				controller.signal,
			)
			expect(calls).toEqual([ids[0]])
		})

		it('fetches nothing once every channel has been refreshed', async () => {
			const calls: string[] = []
			await ensureChannelsSeeded([testChannel.id], db, async (id) => {
				calls.push(id)
			})
			expect(calls).toEqual([])
		})
	})

	// ---------------------------------------------------------------------------
	// fetchFeed: DB-backed subscription candidates, no live getChannelUploads call on a warm DB
	// ---------------------------------------------------------------------------

	describe('fetchFeed', () => {
		let testVideo: ReturnType<typeof videoFactory.build>
		let testChannel: ReturnType<typeof channelFactory.build>

		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>

		beforeAll(async () => {
			testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			const now = new Date()
			testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: now })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: testChannel.id })
			// 20 days old: within SUBSCRIPTION_MAX_AGE (30d, so listSubscriptionVideos returns it) but
			// outside SEED_MAX_AGE (14d, so pickSeeds excludes it) — keeps getRelatedVideos (the one
			// remaining live request source) from being called in this test.
			testVideo = await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				title: 'Test video',
				views: 100,
				publishedAt: new Date(now.getTime() - 20 * DAY),
				updatedAt: now,
			})
		})

		it('reads subscription candidates from a warm DB without calling getChannelUploads', async () => {
			const videos = await fetchFeed(testUser, db)

			expect(videos.map((v) => v.id)).toContain(testVideo.id)
		})
	})

	describe('fetchFeedFull: ranking signals', () => {
		const sourceCtr = spyOn(metrics, 'sourceCtr')
		const skippedChannels = spyOn(metrics, 'skippedChannels')
		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>

		beforeEach(async () => {
			sourceCtr.mockClear()
			skippedChannels.mockClear()
			testUser = await userRowFactory.transient({ db }).create()
			// A user without subscriptions gets an empty feed before the signals are read.
			const testChannel = await channelFactory.transient({ db }).create()
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: testChannel.id })
		})

		it('loads the CTR and skipped-channel aggregates once for repeated renders within the TTL', async () => {
			await fetchFeedFull(testUser, db, noRelated)
			await fetchFeedFull(testUser, db, noRelated)

			expect(sourceCtr).toHaveBeenCalledTimes(1)
			expect(skippedChannels).toHaveBeenCalledTimes(1)
		})

		it('loads them separately for another user', async () => {
			const otherUser = await userRowFactory.transient({ db }).create()
			const otherChannel = await channelFactory.transient({ db }).create()
			await subscriptionFactory
				.transient({ db })
				.create({ userId: otherUser.id, channelId: otherChannel.id })

			await fetchFeedFull(testUser, db, noRelated)
			await fetchFeedFull(otherUser, db, noRelated)

			expect(sourceCtr).toHaveBeenCalledTimes(2)
			expect(skippedChannels).toHaveBeenCalledTimes(2)
		})
	})

	describe('fetchFeedFull: feed size', () => {
		beforeEach(() => {
			resetFeedPoolsForTests()
		})

		describe('with plenty of candidates and one channel that fills its cap', () => {
			let feed: Awaited<ReturnType<typeof fetchFeedFull>> = []

			beforeEach(async () => {
				const now = Date.now()
				const testUser = await userRowFactory.transient({ db }).create()

				const channels = await channelFactory
					.transient({ db })
					.createList(25, { refreshedAt: new Date(now) })

				const busyChannel = await channelFactory
					.transient({ db })
					.create({ refreshedAt: new Date(now) })

				const subscribed = [...channels, busyChannel]

				await Promise.all(
					subscribed.map(async (channel) => {
						await subscriptionFactory
							.transient({ db })
							.create({ userId: testUser.id, channelId: channel.id })
					}),
				)

				await Promise.all(
					channels.map(async (channel) => {
						await videoFactory.transient({ db }).createList(4, {
							channelId: channel.id,
							views: 1000,
							publishedAt: new Date(now - DAY),
							updatedAt: new Date(now),
						})
					}),
				)

				await videoFactory.transient({ db }).createList(30, {
					channelId: busyChannel.id,
					views: 1_000_000,
					publishedAt: new Date(now - DAY),
					updatedAt: new Date(now),
				})

				const recommendations = Array.from({ length: 40 }, (_, index) => ({
					video: feedCardFactory
						.transient({ channelId: () => `UCrec${`${index}`.padStart(19, '0')}` })
						.build({
							id: `rec${`${index}`.padStart(8, '0')}`,
							views: 5000,
							publishedAt: now - DAY,
						}),
					score: 3,
				}))

				const signature = subscribed
					.map(({ id }) => id)
					.toSorted()
					.join(',')

				setCurrentSubscriptionSignature(testUser.id, signature)
				publishRecommendationPool(testUser.id, signature, recommendations, db)
				feed = await fetchFeedFull(testUser, db, noRelated)
			})

			it('returns exactly 60 items', () => {
				expect(feed).toHaveLength(60)
			})

			it('keeps the default 3:2 subscription to recommendation mix', () => {
				const subscriptions = feed.filter(({ source }) => source === 'subscription')

				expect([subscriptions.length, feed.length - subscriptions.length]).toEqual([36, 24])
			})

			it('holds every channel to its cap and lists no video twice', () => {
				const topChannels = Map.groupBy(feed.slice(0, 24), ({ video }) => video.channel.id)
				const allChannels = Map.groupBy(feed, ({ video }) => video.channel.id)

				/*
				 * The caps are upper bounds. The order is a random sample, so no channel is sure to
				 * reach 4: asserting exactly 4 failed about one run in 25.
				 */
				expect(
					Math.max(...[...topChannels.values()].map((items) => items.length)),
				).toBeLessThanOrEqual(2)
				expect(
					Math.max(...[...allChannels.values()].map((items) => items.length)),
				).toBeLessThanOrEqual(4)
				expect(new Set(feed.map(({ video }) => video.id)).size).toBe(60)
			})
		})

		describe('with a pool that cannot fill the feed', () => {
			it.each([
				[12, 48],
				[7, 12],
				[3, 6],
			])('turns %d channels of 4 videos into %d items', async (channelCount, expected) => {
				const now = Date.now()
				const testUser = await userRowFactory.transient({ db }).create()

				const channels = await channelFactory
					.transient({ db })
					.createList(channelCount, { refreshedAt: new Date(now) })

				await Promise.all(
					channels.map(async (channel) => {
						await subscriptionFactory
							.transient({ db })
							.create({ userId: testUser.id, channelId: channel.id })
						await videoFactory.transient({ db }).createList(4, {
							channelId: channel.id,
							views: 1000,
							publishedAt: new Date(now - DAY),
							updatedAt: new Date(now),
						})
					}),
				)

				expect(await fetchFeedFull(testUser, db, noRelated)).toHaveLength(expected)
			})
		})
	})

	// ---------------------------------------------------------------------------
	// Query plan and performance: 200 channels x ~50 videos
	// ---------------------------------------------------------------------------

	describe('subscription feed query: index usage and performance', () => {
		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>
		const CHANNEL_COUNT = 200
		const VIDEOS_PER_CHANNEL = 50
		let channels: (typeof channelsTable.$inferSelect)[] = []

		beforeAll(async () => {
			testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			const now = Date.now()

			channels = await channelFactory
				.transient({ db })
				.createList(CHANNEL_COUNT, { title: 'Test channel', refreshedAt: new Date(now) })
			await subscriptionFactory
				.transient({
					db,
					attributes: (sequence) => ({ channelId: channels[(sequence - 1) % CHANNEL_COUNT].id }),
				})
				.createList(CHANNEL_COUNT, { userId: testUser.id })
			// Spread each channel's videos over 50 days to exercise the publishedAt range index.
			await videoFactory
				.transient({
					db,
					attributes: (sequence) => {
						const index = (sequence - 1) % (CHANNEL_COUNT * VIDEOS_PER_CHANNEL)
						const testChannel = channels[Math.floor(index / VIDEOS_PER_CHANNEL)]

						return {
							channelId: testChannel.id,
							title: testChannel.title,
							publishedAt: new Date(now - (index % VIDEOS_PER_CHANNEL) * DAY),
						}
					},
				})
				.createList(CHANNEL_COUNT * VIDEOS_PER_CHANNEL, { updatedAt: new Date(now) })
		})

		it('uses the subscriptions PK, the videos(channelId, type, publishedAt) index and the playlist_videos PK, no full videos scan', () => {
			const since = new Date(Date.now() - 30 * DAY)

			const query = subscriptionVideosQuery(
				testUser,
				{ types: ['video'], since, limit: 60, withProgress: true },
				db,
			)

			const { sql, params } = query.toSQL()

			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const plan = sqlite.query(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as {
				detail: string
			}[]

			invariant.log(
				'[feed.spec] subscription query plan:',
				plan.map((p) => p.detail),
			)

			expect(plan.some((p) => p.detail.includes('videos_channel_type_published_at'))).toBe(true)
			expect(plan.some((p) => p.detail.includes('publishedAt>?'))).toBe(true)
			// oxlint-disable-next-line eslint/require-unicode-regexp
			expect(plan.some((p) => /^SCAN videos\b/.test(p.detail))).toBe(false)
			// The watch-progress join probes playlist_videos by its (playlistId, videoId) primary key.
			expect(
				plan.some((p) =>
					// oxlint-disable-next-line eslint/require-unicode-regexp
					/SEARCH playlist_videos .*\(playlistId=\? AND videoId=\?\)/.test(p.detail),
				),
			).toBe(true)
		})

		it(`times the real subscriptions-page path (subscriptions read, ensureChannelsSeeded, page query with since, getChannelsInfo) for ${CHANNEL_COUNT} channels x ~${VIDEOS_PER_CHANNEL} videos spread over ${VIDEOS_PER_CHANNEL} days, warm DB`, async () => {
			const channelIds = channels.map((c) => c.id)

			// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
			const doNotFetch = async (id: string): Promise<never> => {
				throw new Error(`should not fetch ${id}: DB is warm`)
			}

			const start = performance.now()

			const subscriptions = await db
				.select({ channelId: subscriptionsTable.channelId })
				.from(subscriptionsTable)
				.where(eq(subscriptionsTable.userId, testUser.id))

			await ensureChannelsSeeded(
				subscriptions.map((s) => s.channelId),
				db,
				doNotFetch,
			)

			const { videos } = await listSubscriptionVideos(
				testUser,
				{ since: new Date(Date.now() - 30 * DAY) },
				db,
			)

			await getChannelsInfo(channelIds, { db, fetchInfo: doNotFetch })
			const elapsedMs = performance.now() - start
			invariant.log(
				`[feed.spec] subscriptions-page path: ${elapsedMs.toFixed(2)}ms for ${videos.length} videos`,
			)

			// The default page fills whole rows of 2, 3 and 4 columns.
			expect(videos.length).toBe(60)
			expect(videos.length % 12).toBe(0)
			expect(elapsedMs).toBeLessThan(150)
		})
	})

	// ---------------------------------------------------------------------------
	// diversify: ≤ 2 in first 24, ≤ 4 overall
	// ---------------------------------------------------------------------------

	describe('diversify: channel cap ≤ 4 overall', () => {
		it('allows at most 4 videos per channel across all positions', () => {
			// 5 videos from one channel mixed into a 32-item list (8 from other channels)
			const items = feedCardFactory
				.transient({
					channelId: (sequence) => {
						const index = (sequence - 1) % 32

						return index % 4 === 0 ? 'big-ch' : `other-${index}`
					},
				})
				.buildList(32)

			const result = diversify(items)
			const counts = new Map<string, number>()

			for (const v of result) {
				// oxlint-disable-next-line typescript/no-non-null-assertion
				counts.set(v.channel.id!, (counts.get(v.channel.id!) ?? 0) + 1)
			}

			expect(counts.get('big-ch')).toBeLessThanOrEqual(4)
		})
	})

	describe('fillLastRow', () => {
		it.each([
			[60, 60],
			[59, 48],
			[25, 24],
			[12, 12],
			[11, 11],
			[0, 0],
		])('turns %d items into %d', (count, expected) => {
			expect(fillLastRow(feedCardFactory.buildList(count))).toHaveLength(expected)
		})
	})

	describe('fetchFeedFull: refreshing', () => {
		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>

		/** A user with `channelCount` channels of 2 videos, and recommendations from other channels. */
		async function seedFeed(channelCount: number, recommended = channelCount): Promise<void> {
			const now = Date.now()
			testUser = await userRowFactory.transient({ db }).create()

			const channels = await channelFactory
				.transient({ db })
				.createList(channelCount, { refreshedAt: new Date(now) })

			await Promise.all(
				channels.map(async ({ id }) => {
					await subscriptionFactory.transient({ db }).create({ userId: testUser.id, channelId: id })
					await videoFactory.transient({ db }).createList(2, {
						channelId: id,
						views: 1000,
						publishedAt: new Date(now - DAY),
						updatedAt: new Date(now),
					})
				}),
			)

			const signature = channels
				.map(({ id }) => id)
				.toSorted()
				.join(',')

			setCurrentSubscriptionSignature(testUser.id, signature)
			publishRecommendationPool(
				testUser.id,
				signature,
				Array.from({ length: recommended }, () => ({
					video: feedCardFactory.build({
						id: randomUUIDv7().slice(-11),
						publishedAt: now - DAY,
						channel: { id: `UC${randomUUIDv7().slice(-22)}` },
					}),
					score: 3,
				})),
				db,
			)
		}

		async function load(): Promise<Awaited<ReturnType<typeof fetchFeedFull>>> {
			const feed = await fetchFeedFull(testUser, db, noRelated)
			await metrics.recordImpressions(testUser, feed, db)

			return feed
		}

		beforeEach(() => {
			resetFeedPoolsForTests()
		})

		afterEach(() => {
			setSystemTime()
		})

		it('repeats no video while there are others', async () => {
			await seedFeed(60)

			const first = await load()
			const second = await load()
			const shown = new Set(first.map(({ video }) => video.id))

			expect(second).toHaveLength(60)
			expect(second.filter(({ video }) => shown.has(video.id))).toEqual([])
		})

		it('repeats videos rather than coming up short once everything was shown', async () => {
			await seedFeed(8)

			const first = await load()
			const second = await load()

			expect(first).toHaveLength(24)
			expect(second).toHaveLength(24)
		})

		it('goes round everything instead of showing the best videos again', async () => {
			await seedFeed(40)

			const start = Date.now()
			const tops: string[][] = []

			for (let minute = 0; minute < 6; minute += 1) {
				setSystemTime(start + minute * 60_000)
				// oxlint-disable-next-line eslint/no-await-in-loop -- each load depends on the last
				const feed = await load()
				tops.push(feed.slice(0, 24).map(({ video }) => video.id))
			}

			const repeats = tops.slice(1).map((top, index) => {
				const previous = new Set(tops[index])

				return top.filter((id) => previous.has(id)).length
			})

			expect(repeats).toEqual([0, 0, 0, 0, 0])
		})

		it('keeps a fifth of the page for recommendations when only subscriptions are new', async () => {
			await seedFeed(80, 12)
			await load()
			const second = await load()

			expect(second.filter(({ source }) => source === 'recommendation')).toHaveLength(12)
		})

		it('still recommends new videos of channels the user keeps skipping', async () => {
			await seedFeed(60)

			const channelIds = db
				.select({ id: videosTable.channelId })
				.from(feedRecommendationsTable)
				.innerJoin(videosTable, eq(videosTable.id, feedRecommendationsTable.videoId))
				.where(eq(feedRecommendationsTable.userId, testUser.id))
				.all()
				.flatMap(({ id }) => id ?? [])

			spyOn(metrics, 'skippedChannels').mockResolvedValueOnce(new Set(channelIds))
			const feed = await load()

			expect(feed.filter(({ source }) => source === 'recommendation')).toHaveLength(24)
		})
	})

	describe('related-video seeds', () => {
		beforeEach(() => {
			resetFeedPoolsForTests()
		})

		it('draws other subscription videos on the next build', async () => {
			const { user } = await subscribe(40)
			const first = await lookedUp(user)
			const second = await lookedUp(user)

			expect(first).toHaveLength(15)
			expect(second.toSorted()).not.toEqual(first.toSorted())
		})

		it('draws other videos of the same few channels on the next build', async () => {
			const { user } = await subscribe(5, 12)
			const first = await lookedUp(user)
			const second = await lookedUp(user)

			expect(first).toHaveLength(10)
			expect(second.toSorted()).not.toEqual(first.toSorted())
		})

		it('looks a video up once when it is liked and from a subscription', async () => {
			const { user, videoIds } = await subscribe(6)

			db.insert(videoRatingsTable)
				.values(videoIds.map((videoId) => ({ userId: user.id, videoId, value: 1 as const })))
				.run()

			const seeds = await lookedUp(user)

			expect(seeds.toSorted()).toEqual(videoIds.toSorted())
		})
	})

	describe('rotateSeeds', () => {
		it('keeps the first seeds and draws the rest from the others', () => {
			const draws = [0.1, 0.9, 0.5]

			expect(
				rotateSeeds(['a', 'b', 'c', 'd', 'e'], { total: 4, kept: 2 }, () => draws.shift() ?? 0),
			).toEqual(['a', 'b', 'd', 'e'])
		})

		it('returns every seed when there are fewer than asked for', () => {
			expect(rotateSeeds(['a', 'b', 'c'], { total: 8, kept: 2 }).toSorted()).toEqual([
				'a',
				'b',
				'c',
			])
		})
	})

	// ---------------------------------------------------------------------------
	// weightedSample: fixed RNG → deterministic, high-score wins
	// ---------------------------------------------------------------------------

	describe('weightedSample: fixed RNG', () => {
		it('always picks the highest-scored candidate when rng returns a constant', () => {
			// `rng = () => 0.5`; `key = 0.5^(1/score)`; higher score → key closer to 1
			// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
			const rng = () => 0.5
			const highScoreVideo = feedCardFactory.build({ title: 'High score video' })
			const lowScoreVideo = feedCardFactory.build({ title: 'Low score video' })

			const candidates = [
				{ video: highScoreVideo, score: 100 },
				{ video: lowScoreVideo, score: 1 },
			]

			const result = weightedSample(candidates, 1, rng)
			expect(result[0]?.id).toBe(highScoreVideo.id)
		})

		it('selects the small-channel 10x outlier over the big-channel median with fixed RNG', () => {
			// Small channel: 10× outlier (10k views, median 1k) → high relative score
			// big channel: median video (1k views, median 1k) → low relative score
			const now = Date.now()

			const smallChannelVideo = feedCardFactory.build({
				title: 'Small channel video',
				views: 10_000,
				publishedAt: now,
			})

			const bigChannelVideo = feedCardFactory.build({
				title: 'Big channel video',
				views: 1000,
				publishedAt: now,
			})

			const smallScore = relativeScore(smallChannelVideo, 1000)
			const bigScore = relativeScore(bigChannelVideo, 1000)

			const candidates = [
				{ video: smallChannelVideo, score: smallScore },
				{ video: bigChannelVideo, score: bigScore },
			]

			const result = weightedSample(candidates, 1, () => 0.5)
			expect(result[0]?.id).toBe(smallChannelVideo.id)
		})

		it('still ranks scores too low for rng^(1/score) to tell apart', () => {
			const lower = feedCardFactory.build()
			const higher = feedCardFactory.build()

			const result = weightedSample(
				[
					{ video: lower, score: 1e-5 },
					{ video: higher, score: 1e-4 },
				],
				1,
				() => 0.5,
			)

			expect(result[0]?.id).toBe(higher.id)
		})
	})

	// ---------------------------------------------------------------------------
	// fetchFeed: warm render < 100ms for 300 subscriptions
	// ---------------------------------------------------------------------------

	describe('fetchFeed: warm render performance (300 subscriptions)', () => {
		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>
		const CHANNEL_COUNT = 300
		const VIDEOS_PER_CHANNEL = 30
		// All videos 20 days old: within SUBSCRIPTION_MAX_AGE (30d) but outside SEED_MAX_AGE (14d)
		// so pickSeeds returns empty and getRelatedVideos is never called.
		const VIDEO_AGE_MS = 20 * DAY

		beforeAll(async () => {
			testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			const now = Date.now()

			const channels = await channelFactory
				.transient({ db })
				.createList(CHANNEL_COUNT, { refreshedAt: new Date(now) })

			await subscriptionFactory
				.transient({
					db,
					attributes: (sequence) => ({ channelId: channels[(sequence - 1) % CHANNEL_COUNT].id }),
				})
				.createList(CHANNEL_COUNT, { userId: testUser.id })
			await videoFactory
				.transient({
					db,
					attributes: (sequence) => {
						const index = (sequence - 1) % (CHANNEL_COUNT * VIDEOS_PER_CHANNEL)
						const testChannel = channels[Math.floor(index / VIDEOS_PER_CHANNEL)]
						const videoIndex = index % VIDEOS_PER_CHANNEL

						return {
							channelId: testChannel.id,
							title: testChannel.title,
							views: 1000 + videoIndex * 10,
							publishedAt: new Date(now - VIDEO_AGE_MS - videoIndex * 60_000),
						}
					},
				})
				.createList(CHANNEL_COUNT * VIDEOS_PER_CHANNEL, { updatedAt: new Date(now) })
		})

		it(`warm fetchFeed returns in under 100ms for ${CHANNEL_COUNT} subscriptions`, async () => {
			// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
			const noFetch = async (id: string): Promise<never> => {
				throw new Error(`should not fetch ${id}`)
			}

			// Cold call: populates the subscription pool cache. Budget: < 1.5 s (FEED-2).
			const coldStart = performance.now()
			await fetchFeed(testUser, db, noFetch)
			expect(performance.now() - coldStart).toBeLessThan(1500)

			// Warm call: subscription pool cached, timed.
			const start = performance.now()
			const videos = await fetchFeed(testUser, db, noFetch)
			const elapsed = performance.now() - start
			invariant.log(`[feed.spec] warm fetchFeed: ${elapsed.toFixed(2)}ms, ${videos.length} videos`)
			expect(elapsed).toBeLessThan(100)
			expect(videos.length).toBeGreaterThan(0)
		})
	})

	// ---------------------------------------------------------------------------
	// fetchFeed: cold render < 1.5s; never waits on recommendation fetch
	// ---------------------------------------------------------------------------

	describe('fetchFeed: cold render does not wait on recommendation fetch', () => {
		let testVideo: ReturnType<typeof videoFactory.build>
		let testChannel: ReturnType<typeof channelFactory.build>

		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>
		// Use a never-resolving fetchRelated to prove fetchFeed returns before the build finishes.
		let neverResolve: Promise<RelatedVideo[]>
		let resolveRelated!: (v: RelatedVideo[]) => void

		beforeAll(async () => {
			testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
			neverResolve = new Promise<RelatedVideo[]>((resolve) => {
				resolveRelated = resolve
			})

			const now = Date.now()
			testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(now) })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: testChannel.id })
			// Recent video (5 days old) so pickSeeds selects it and triggers the fetchRelated stub.
			testVideo = await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				title: 'Test video',
				views: 5000,
				publishedAt: new Date(now - 5 * DAY),
				updatedAt: new Date(now),
			})
		})

		it('returns the subscription pool immediately even when fetchRelated never resolves', async () => {
			const start = performance.now()

			const videos = await fetchFeed(
				testUser,
				db,
				// oxlint-disable-next-line typescript/promise-function-async
				() => neverResolve,
			)

			const elapsed = performance.now() - start
			invariant.log(`[feed.spec] cold fetchFeed (never-resolving fetch): ${elapsed.toFixed(2)}ms`)
			expect(elapsed).toBeLessThan(1500)
			expect(videos.map((v) => v.id)).toContain(testVideo.id)
			// Unblock the pending build so the module-level map doesn't hold stale state.
			resolveRelated([])
		})

		it('includes recommendations once the build finishes', async () => {
			const recommendationsUser = await userRowFactory
				.transient({ db })
				.create({ displayName: 'Recommendations user' })

			const now = Date.now()

			// oxlint-disable-next-line eslint/no-shadow
			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(now) })

			await subscriptionFactory
				.transient({ db })
				.create({ userId: recommendationsUser.id, channelId: testChannel.id })
			await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				title: 'Test video',
				views: 5000,
				publishedAt: new Date(now - 5 * DAY),
				updatedAt: new Date(now),
			})

			const relatedVideo = relatedVideoFactory.build({
				title: 'Related video',
				views: 10_000,
				uploadedAt: now - 10 * DAY,
			})

			// Cold call: returns subscription pool, starts background build.
			const first = await fetchFeed(recommendationsUser, db, async () => [relatedVideo])

			expect(first.map((v) => v.id)).not.toContain(relatedVideo.id)

			await settleRecommendationBuilds(recommendationsUser.id)

			expect(recommendationPoolSignature(recommendationsUser.id)).toBeDefined()

			// Second call: subscription pool (warm) + recommendation pool.
			const second = await fetchFeed(recommendationsUser, db, async () => [relatedVideo])

			expect(second.map((v) => v.id)).toContain(relatedVideo.id)
		})
	})

	describe('recommendation seed attribution', () => {
		// The liked seed fades to half weight; the subscription seed always weighs 1.
		const NOW = Date.UTC(2026, 5, 1)
		const LIKED_AT = new Date(NOW - 7 * DAY)

		// Its own ids, apart from the sequences the seed rows and channels are numbered from.
		const related = relatedVideoFactory.build({
			id: 'relatedSeed',
			channelId: 'UCrelatedchannelxxxxxxxx',
			views: 10_000,
			uploadedAt: NOW - DAY,
		})

		beforeEach(() => {
			setSystemTime(new Date(NOW))
		})

		afterEach(() => {
			setSystemTime()
		})

		/**
		 * Builds a pool for a user with two seeds, the liked one looked up first, and returns the
		 * score saved for `related`. Each lookup answers with the related videos given for its seed.
		 */
		async function scoreRelated(lookups: {
			liked: () => Promise<RelatedVideo[]>
			subscription: () => Promise<RelatedVideo[]>
		}): Promise<number | undefined> {
			const user = await userRowFactory.transient({ db }).create()
			const channel = await channelFactory.transient({ db }).create()
			await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

			const subscriptionSeed = await videoFactory.transient({ db }).create({
				channelId: channel.id,
				publishedAt: new Date(NOW - DAY),
				views: 5000,
				updatedAt: new Date(NOW),
			})

			const likedSeed = await videoFactory.transient({ db }).create()

			db.insert(videoRatingsTable)
				.values({ userId: user.id, videoId: likedSeed.id, value: 1, ratedAt: LIKED_AT })
				.run()

			await fetchFeedFull(user, db, async (videoId) => {
				if (videoId === likedSeed.id) {
					return lookups.liked()
				}

				expect(videoId).toBe(subscriptionSeed.id)

				return lookups.subscription()
			})
			await settleRecommendationBuilds(user.id)

			const saved = db
				.select({
					videoId: feedRecommendationsTable.videoId,
					score: feedRecommendationsTable.score,
				})
				.from(feedRecommendationsTable)
				.where(eq(feedRecommendationsTable.userId, user.id))
				.all()

			expect(saved.map((row) => row.videoId)).toEqual([related.id])

			return saved[0]?.score
		}

		async function findsRelated(): Promise<RelatedVideo[]> {
			return [related]
		}

		it('scores a result the same whether an earlier liked seed fails or finds nothing', async () => {
			const afterEmpty = await scoreRelated({ liked: noRelated, subscription: findsRelated })
			const afterFailure = await scoreRelated({ liked: failedLookup, subscription: findsRelated })

			expect(afterEmpty).toBeNumber()
			expect(afterFailure).toBe(afterEmpty)
		})

		it('keeps the like bonus and weight of a liked seed when another seed fails', async () => {
			const fromSubscription = await scoreRelated({ liked: noRelated, subscription: findsRelated })
			const fromLiked = await scoreRelated({ liked: findsRelated, subscription: failedLookup })

			invariant(fromSubscription !== undefined, 'the subscription seed found the related video')
			// ×1.1 like bonus, ×0.5 for a like a week old.
			expect(fromLiked).toBeCloseTo(fromSubscription * 1.1 * 0.5, 10)
		})
	})

	// ---------------------------------------------------------------------------
	// fetchFeed: watched subscription videos never shown (end-to-end, real history API)
	// ---------------------------------------------------------------------------

	describe('fetchFeed: watched subscription videos excluded end-to-end', () => {
		let testChannel: ReturnType<typeof channelFactory.build>

		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>
		let watchedVideo: ReturnType<typeof videoFactory.build>
		let unwatchedVideo: ReturnType<typeof videoFactory.build>

		beforeAll(async () => {
			testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			await playlistFactory.transient({ db, systemUserId: testUser.id }).createList(3)
			const now = Date.now()
			testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(now) })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: testChannel.id })
			watchedVideo = await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				title: 'Watched video',
				views: 1000,
				publishedAt: new Date(now - 20 * DAY),
				updatedAt: new Date(now),
			})
			unwatchedVideo = await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				title: 'Unwatched video',
				views: 1000,
				publishedAt: new Date(now - 20 * DAY - 1000),
				updatedAt: new Date(now),
			})
			// Real history API — not a stub.
			recordWatch(testUser, watchedVideo.id, db)
		})

		it('excludes watched subscription videos from fetchFeed output', async () => {
			const videos = await fetchFeed(testUser, db, async () => [])

			const ids = videos.map((v) => v.id)
			expect(ids).not.toContain(watchedVideo.id)
			expect(ids).toContain(unwatchedVideo.id)
		})
	})

	describe('fetchFeed: subscription VODs follow the VOD setting', () => {
		let testUser: Awaited<ReturnType<typeof userRowFactory.create>>
		let upload: ReturnType<typeof videoFactory.build>
		let vod: ReturnType<typeof videoFactory.build>

		beforeAll(async () => {
			testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			await playlistFactory.transient({ db, systemUserId: testUser.id }).createList(3)
			const now = Date.now()

			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(now) })

			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: testChannel.id })
			upload = await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				views: 1000,
				publishedAt: new Date(now - 20 * DAY),
				updatedAt: new Date(now),
			})
			vod = await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				type: 'vod',
				views: 1000,
				publishedAt: new Date(now - 20 * DAY - 1000),
				updatedAt: new Date(now),
			})
		})

		it('keeps a subscription VOD while VODs are on', async () => {
			const videos = await fetchFeed(testUser, db, noRelated)
			const ids = videos.map((v) => v.id)

			expect(ids).toContain(upload.id)
			expect(ids).toContain(vod.id)
		})

		it('leaves a subscription VOD out once VODs are off', async () => {
			const user = {
				...testUser,
				preferences: { ...testUser.preferences, recommendVods: false },
			}

			const videos = await fetchFeed(user, db, noRelated)
			const ids = videos.map((v) => v.id)

			expect(ids).toContain(upload.id)
			expect(ids).not.toContain(vod.id)
		})
	})

	// ---------------------------------------------------------------------------
	// fetchFeed: watched recommendation videos never shown (end-to-end)
	// ---------------------------------------------------------------------------

	describe('fetchFeed: watched recommendation videos excluded end-to-end', () => {
		it('excludes watched videos from the recommendation pool', async () => {
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })

			await playlistFactory.transient({ db, systemUserId: testUser.id }).createList(3)
			const now = Date.now()

			// Subscription channel + video (old, so pickSeeds skips it).
			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(now) })

			await subscriptionFactory
				.transient({ db })
				.create({ userId: testUser.id, channelId: testChannel.id })
			await videoFactory.transient({ db }).create({
				channelId: testChannel.id,
				title: 'Test video',
				views: 1000,
				publishedAt: new Date(now - 20 * DAY),
				updatedAt: new Date(now),
			})

			// External channel + two videos (one watched, one not); not subscribed.
			const externalChannel = await channelFactory
				.transient({ db })
				.create({ title: 'External channel', refreshedAt: new Date(now) })

			const watchedRecommendationVideo = await videoFactory.transient({ db }).create({
				channelId: externalChannel.id,
				title: 'Watched recommendation video',
				views: 5000,
				publishedAt: new Date(now - 5 * DAY),
				updatedAt: new Date(now),
			})

			const unwatchedRecommendationVideo = await videoFactory.transient({ db }).create({
				channelId: externalChannel.id,
				title: 'Unwatched recommendation video',
				views: 5000,
				publishedAt: new Date(now - 5 * DAY - 1000),
				updatedAt: new Date(now),
			})

			// Mark the watched rec via the real history API.
			recordWatch(testUser, watchedRecommendationVideo.id, db)
			// Also mark it in history so it becomes a seed for loadRecommendations.
			// (watches in history → seeds → fetchRelated is invoked)

			const watchedRelatedVideo = relatedVideoFactory.build({
				title: 'Watched related video',
				id: watchedRecommendationVideo.id,
				views: 5000,
				uploadedAt: now - 5 * DAY,
				channelId: externalChannel.id,
			})

			const unwatchedRelatedVideo = relatedVideoFactory.build({
				title: 'Unwatched related video',
				id: unwatchedRecommendationVideo.id,
				views: 5000,
				uploadedAt: now - 5 * DAY,
				channelId: externalChannel.id,
			})

			// Cold call: subscription pool built; background rec build starts.
			// The watched video in history seeds fetchRelated → returns both watched+unwatched.
			await fetchFeed(testUser, db, async () => [watchedRelatedVideo, unwatchedRelatedVideo])

			await settleRecommendationBuilds(testUser.id)

			expect(recommendationPoolSignature(testUser.id)).toBeDefined()

			// Second call: recommendation pool now available; watched must be excluded.
			const second = await fetchFeed(testUser, db, async () => [
				watchedRelatedVideo,
				unwatchedRelatedVideo,
			])

			const ids = second.map((v) => v.id)
			expect(ids).not.toContain(watchedRecommendationVideo.id)
			expect(ids).toContain(unwatchedRecommendationVideo.id)
		})
	})
})
