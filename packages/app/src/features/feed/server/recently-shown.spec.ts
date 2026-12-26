import { beforeEach, describe, expect, it } from 'bun:test'

import { feedEventsTable } from '#/server/db/schema/feed'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { recentlyShown } from './recently-shown'

const HOUR = 60 * 60_000

const NOW = Date.UTC(2026, 5, 1)

const { db } = createTestDb()

describe('recentlyShown', () => {
	let user: Awaited<ReturnType<typeof userRowFactory.create>>

	beforeEach(async () => {
		user = await userRowFactory.transient({ db }).create()
	})

	function show(videoId: string, { hoursAgo = 0, clicked = false, viewer = user } = {}) {
		db.insert(feedEventsTable)
			.values({
				userId: viewer.id,
				videoId,
				channelId: 'channel',
				source: 'subscription',
				position: 0,
				shownAt: new Date(NOW - hoursAgo * HOUR),
				clickedAt: clicked ? new Date(NOW) : null,
			})
			.run()
	}

	it('tells when each video of the last three days was last shown', () => {
		show('twice', { hoursAgo: 9 })
		show('twice', { hoursAgo: 2 })
		show('once', { hoursAgo: 71 })
		show('old', { hoursAgo: 73 })

		expect(recentlyShown(user, db, NOW)).toEqual(
			new Map([
				['twice', NOW - 2 * HOUR],
				['once', NOW - 71 * HOUR],
			]),
		)
	})

	it("ignores videos the user opened and another user's impressions", async () => {
		show('opened', { clicked: true })
		show('theirs', { viewer: await userRowFactory.transient({ db }).create() })

		expect(recentlyShown(user, db, NOW).size).toBe(0)
	})

	it('ignores what was recorded before watch history was turned off', () => {
		show('video')

		const preferences = { ...DEFAULT_PREFERENCES, captions: [], watchHistory: false }

		expect(recentlyShown({ ...user, preferences }, db, NOW).size).toBe(0)
	})
})
