import { describe, expect, it } from 'bun:test'

import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { listSubscriptionVideos } from './feed'

const DAY = 86_400_000

const { db } = createTestDb()

describe('pages of subscription videos', () => {
	const now = Date.now()
	const since = new Date(now - 30 * DAY)

	/* One subscribed channel with a video at each age, in days; the ids are in the order of `ages`. */
	async function feedOf(ages: number[]) {
		const user = await userRowFactory.transient({ db }).create()
		const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

		const videos = await Promise.all(
			ages.map(async (age) =>
				videoFactory
					.transient({ db })
					.create({ channelId: channel.id, publishedAt: new Date(now - age * DAY) }),
			),
		)

		return { user, ids: videos.map(({ id }) => id) }
	}

	it('fills a page from older uploads when the last days have too few', async () => {
		const { user, ids } = await feedOf([0.5, 1.5, 3, 7, 12, 29])
		const { videos, nextCursor } = await listSubscriptionVideos(user, { since, limit: 5 }, db)

		expect(videos.map(({ id }) => id)).toEqual(ids.slice(0, 5))
		expect(nextCursor).not.toBeNull()
	})

	it('has no next page when the whole range ends with this one', async () => {
		const { user, ids } = await feedOf([0.5, 1, 20])
		const { videos, nextCursor } = await listSubscriptionVideos(user, { since, limit: 3 }, db)

		expect(videos.map(({ id }) => id)).toEqual(ids)
		expect(nextCursor).toBeNull()
	})

	it('leaves out uploads older than the range it was asked for', async () => {
		const { user, ids } = await feedOf([0.5, 1, 1.5])

		const { videos } = await listSubscriptionVideos(
			user,
			{ since: new Date(now - 1.2 * DAY), limit: 3 },
			db,
		)

		expect(videos.map(({ id }) => id)).toEqual(ids.slice(0, 2))
	})

	it('reaches every upload once, page after page, across gaps longer than any window', async () => {
		const { user, ids } = await feedOf([0.1, 0.2, 1.9, 2.1, 9, 9.5, 25, 26, 29.5])
		const seen: string[] = []
		let cursor: Parameters<typeof listSubscriptionVideos>[1]['cursor']

		do {
			// oxlint-disable-next-line eslint/no-await-in-loop -- each page starts where the one before ended
			const page = await listSubscriptionVideos(user, { since, limit: 2, cursor }, db)
			seen.push(...page.videos.map(({ id }) => id))
			cursor = page.nextCursor ?? undefined
		} while (cursor)

		expect(seen).toEqual(ids)
	})
})
