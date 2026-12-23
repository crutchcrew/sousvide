import { beforeEach, describe, expect, it } from 'bun:test'

import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { countRedundantExclusions, removeRedundantExclusions } from './aislist-exclusions'
import { aislistChannelsTable } from './db/schema/aislist'
import { feedFeedbackTable } from './db/schema/feed'
import { usersTable } from './db/schema/users'

const { db } = createTestDb()

async function listedChannel(): Promise<string> {
	const { channelId } = await aislistChannelRowFactory.transient({ db }).create()

	return channelId
}

function mark(userId: string, targetId: string, kind: 'channel' | 'video' = 'channel'): void {
	db.insert(feedFeedbackTable).values({ userId, kind, targetId }).run()
}

function marks(userId: string): string[] {
	return db
		.select()
		.from(feedFeedbackTable)
		.all()
		.filter((row) => row.userId === userId)
		.map((row) => row.targetId)
}

describe('aislist-exclusions', () => {
	beforeEach(() => {
		db.delete(usersTable).run()
		db.delete(aislistChannelsTable).run()
	})

	it('removes only the marks on listed channels', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const listed = await listedChannel()

		mark(user.id, listed)
		mark(user.id, 'UCnotlisted0000000000000')
		mark(user.id, 'somevideo01', 'video')

		expect(countRedundantExclusions(user, db)).toBe(1)

		removeRedundantExclusions(user, { db })

		expect(countRedundantExclusions(user, db)).toBe(0)
		expect(marks(user.id).toSorted()).toEqual(['UCnotlisted0000000000000', 'somevideo01'])
	})

	it("leaves other users' marks alone", async () => {
		const [user, other] = await userRowFactory.transient({ db }).createList(2)
		const listed = await listedChannel()

		mark(user.id, listed)
		mark(other.id, listed)
		removeRedundantExclusions(user, { db })

		expect(marks(user.id)).toEqual([])
		expect(marks(other.id)).toEqual([listed])
	})

	it('keeps the mark on a subscribed channel, whose videos the list would let onto Home', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const listed = await listedChannel()

		await channelFactory.transient({ db }).create({ id: listed })
		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: listed })
		mark(user.id, listed)
		removeRedundantExclusions(user, { db })

		expect(countRedundantExclusions(user, db)).toBe(0)
		expect(marks(user.id)).toEqual([listed])
	})

	it('keeps every mark of a user who lets AiSList channels in', async () => {
		const row = await userRowFactory.transient({ db }).create()
		const user = { id: row.id, preferences: { hideAiChannels: false } }
		const listed = await listedChannel()

		mark(user.id, listed)
		removeRedundantExclusions(user, { db })

		expect(countRedundantExclusions(user, db)).toBe(0)
		expect(marks(user.id)).toEqual([listed])
	})

	it('removes one mark when given its channel', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const [first, second] = await Promise.all([listedChannel(), listedChannel()])

		mark(user.id, first)
		mark(user.id, second)
		removeRedundantExclusions(user, { db, channelId: first })

		expect(marks(user.id)).toEqual([second])
	})
})
