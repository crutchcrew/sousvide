import { beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'
import { eq, sql } from 'drizzle-orm'

import { fetchFeedFull, resetFeedPoolsForTests } from '#/features/feed/server/feed'
import * as metrics from '#/features/feed/server/metrics'
import { feedEventsTable, feedMetricsDailyTable } from '#/server/db/schema/feed'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { toUser, type User } from '#/server/user'
import type { RelatedVideo } from '#/server/video'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler } from './index'

const { db } = createTestDb()

const DAY = 24 * 60 * 60 * 1000

const feedDocument = type({ items: type({ video: { id: 'string' } }).array() })

/** The user's feed rows, and the impressions in the instance-wide daily totals. */
interface Recorded {
	rows: number
	daily: number
}

function recorded(userId: string): Recorded {
	const rows = db
		.select({ id: feedEventsTable.id })
		.from(feedEventsTable)
		.where(eq(feedEventsTable.userId, userId))
		.all().length

	const daily =
		db
			.select({
				impressions: sql<number>`coalesce(sum(${feedMetricsDailyTable.impressions}), 0)`.mapWith(
					Number,
				),
			})
			.from(feedMetricsDailyTable)
			.get()?.impressions ?? 0

	return { rows, daily }
}

/** A user subscribed to one channel with one recent upload, with watch history on or off. */
async function viewerWithFeed(watchHistory: boolean): Promise<User> {
	const viewer = await userRowFactory.transient({ db }).create({
		preferences: { ...DEFAULT_PREFERENCES, captions: [], watchHistory },
	})

	const channel = await channelFactory.transient({ db }).create()

	await subscriptionFactory.transient({ db }).create({ userId: viewer.id, channelId: channel.id })

	await videoFactory.transient({ db }).create({
		channelId: channel.id,
		publishedAt: new Date(Date.now() - DAY),
		updatedAt: new Date(),
	})

	return toUser(viewer)
}

function byVideoId(a: { video: { id: string } }, b: { video: { id: string } }): number {
	return a.video.id.localeCompare(b.video.id)
}

describe('GET /api/feed', () => {
	describe('with subscriptions', () => {
		const fetchRelated = mock<(videoId: string) => Promise<RelatedVideo[]>>().mockResolvedValue([])
		const recordImpressions = spyOn(metrics, 'recordImpressions')

		beforeEach(() => {
			resetFeedPoolsForTests()
			fetchRelated.mockClear()
			recordImpressions.mockClear()
		})

		it('returns the items the home partial renders, without caching', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })
			const firstChannel = await channelFactory.transient({ db }).create()
			const secondChannel = await channelFactory.transient({ db }).create()

			await Promise.all(
				[firstChannel, secondChannel].map(async (channel) => {
					const subscription = await subscriptionFactory
						.transient({ db })
						.create({ userId: aliceUser.id, channelId: channel.id })

					return subscription
				}),
			)

			await Promise.all(
				[firstChannel, firstChannel, secondChannel].map(async (channel) => {
					const video = await videoFactory.transient({ db }).create({
						channelId: channel.id,
						publishedAt: new Date(Date.now() - DAY),
						views: 5000,
						updatedAt: new Date(),
					})

					return video
				}),
			)

			const partialItems = await fetchFeedFull(aliceUser, db, fetchRelated)

			const response = await createGetHandler(
				db,
				fetchRelated,
			)(apiContextStub(new Request('http://localhost/api/feed'), { locals: { user: aliceUser } }))

			const body = feedDocument.assert(await response.json())

			// Through JSON, since the wire form is what the app receives.
			const expected = feedDocument.assert(
				await Response.json({ items: partialItems }).json(),
			).items

			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(expected).toHaveLength(3)
			// A subset: the native cards add signed image URLs to what the partial renders.
			expect(body.items.toSorted(byVideoId)).toMatchObject(expected.toSorted(byVideoId))
			expect(recordImpressions).toHaveBeenCalledTimes(1)
		})

		it('signs the thumbnails and channel avatars, with no upstream or /img/ URL', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

			const channel = await channelFactory.transient({ db }).create({
				avatarUrl: 'https://yt3.ggpht.com/chef=s88-c-k-c0x00ffffff-no-rj',
			})

			await subscriptionFactory
				.transient({ db })
				.create({ userId: aliceUser.id, channelId: channel.id })

			const video = await videoFactory.transient({ db }).create({
				channelId: channel.id,
				publishedAt: new Date(Date.now() - DAY),
				updatedAt: new Date(),
			})

			const response = await createGetHandler(
				db,
				fetchRelated,
			)(
				apiContextStub(new Request('https://video.example/api/feed'), {
					locals: { user: aliceUser },
				}),
			)

			const text = await response.text()

			const { items } = type({
				items: type({
					video: { id: 'string', thumbnailUrl: 'string', channel: { avatarUrl: 'string' } },
				}).array(),
			}).assert(JSON.parse(text))

			expect(items.map((item) => item.video.id)).toEqual([video.id])
			expect(items[0]?.video.thumbnailUrl).toMatch(
				new RegExp(`^https://video\\.example/vi/${video.id}/hqdefault\\.jpg\\?`, 'u'),
			)
			expect(items[0]?.video.channel.avatarUrl).toMatch(
				/^https:\/\/video\.example\/ggpht\/.*=s176\?/u,
			)
			expect(text).not.toMatch(/ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u)
		})
	})

	describe('learning from what it shows', () => {
		const fetchRelated = mock<(videoId: string) => Promise<RelatedVideo[]>>().mockResolvedValue([])

		beforeEach(() => {
			resetFeedPoolsForTests()
		})

		async function load(viewer: User): Promise<number> {
			const response = await createGetHandler(
				db,
				fetchRelated,
			)(apiContextStub(new Request('http://localhost/api/feed'), { locals: { user: viewer } }))

			return feedDocument.assert(await response.json()).items.length
		}

		it('records each video shown, for the user and in the daily totals, with watch history on', async () => {
			const viewer = await viewerWithFeed(true)
			const before = recorded(viewer.id)

			const shown = await load(viewer)
			const after = recorded(viewer.id)

			expect([shown, after.rows, after.daily - before.daily]).toEqual([1, 1, 1])
		})

		it('still shows the feed but saves nothing, not even in the daily totals, with watch history off', async () => {
			const viewer = await viewerWithFeed(false)
			const before = recorded(viewer.id)

			const shown = await load(viewer)
			const after = recorded(viewer.id)

			expect([shown, after.rows, after.daily - before.daily]).toEqual([1, 0, 0])
		})
	})

	describe('without a user', () => {
		it('returns an empty feed', async () => {
			const response = await createGetHandler(db)(
				apiContextStub(new Request('http://localhost/api/feed')),
			)

			expect(await response.json()).toEqual({ items: [] })
		})
	})
})
