import { beforeEach, describe, expect, it } from 'bun:test'

import { feedEventsTable } from '#/server/db/schema/feed'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { restTired, videoFatigue } from './fatigue'

const HOUR = 60 * 60_000

const NOW = Date.UTC(2026, 5, 1)

const { db } = createTestDb()

describe('fatigue', () => {
	let userId = ''

	beforeEach(async () => {
		const user = await userRowFactory.transient({ db }).create()
		userId = user.id
	})

	function show(
		videoId: string,
		{ hoursAgo = 0, position = 0, clicked = false, viewer = userId } = {},
	) {
		db.insert(feedEventsTable)
			.values({
				userId: viewer,
				videoId,
				channelId: 'channel',
				source: 'subscription',
				position,
				shownAt: new Date(NOW - hoursAgo * HOUR),
				clickedAt: clicked ? new Date(NOW) : null,
			})
			.run()
	}

	function isResting(videoId: string): boolean {
		const fatigue = videoFatigue(userId, db, NOW)
		const { resting } = restTired([{ videoId, score: 1 }], (row) => fatigue.get(row.videoId) ?? 0)

		return resting.length === 1
	}

	describe('videoFatigue', () => {
		it.each([
			['just shown near the top', [{ hoursAgo: 0 }], true],
			['shown once, 5 hours ago', [{ hoursAgo: 5 }], true],
			['shown once, 7 hours ago', [{ hoursAgo: 7 }], false],
			['shown twice, 7 hours ago', [{ hoursAgo: 7 }, { hoursAgo: 7 }], true],
			['shown twice, a day ago', [{ hoursAgo: 24 }, { hoursAgo: 24 }], false],
			['just shown far down', [{ position: 24 }], false],
			['shown far down twice', [{ position: 24 }, { position: 40 }], true],
			['opened', [{ clicked: true }], false],
		])('for a video %s', (_, impressions, resting) => {
			for (const impression of impressions) {
				show('video', impression)
			}

			expect(isResting('video')).toBe(resting)
		})

		it("ignores another user's impressions and those older than three days", async () => {
			const other = await userRowFactory.transient({ db }).create()
			show('theirs', { viewer: other.id })
			show('old', { hoursAgo: 73 })

			expect(videoFatigue(userId, db, NOW).size).toBe(0)
		})
	})

	describe('restTired', () => {
		it('keeps every candidate and lowers scores by fatigue', () => {
			const { fresh, resting } = restTired(
				[
					{ fatigue: 0, score: 10 },
					{ fatigue: 0.5, score: 10 },
					{ fatigue: 1, score: 10 },
					{ fatigue: 4, score: 17 },
				],
				({ fatigue }) => fatigue,
			)

			expect(fresh.map(({ score }) => score)).toEqual([10, 10 / 3])
			expect(resting.map(({ score }) => score)).toEqual([2, 1])
		})
	})
})
