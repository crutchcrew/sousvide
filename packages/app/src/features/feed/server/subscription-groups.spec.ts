import { beforeEach, describe, expect, it } from 'bun:test'

import { and, eq } from 'drizzle-orm'

import {
	subscriptionGroupChannelsTable,
	subscriptionGroupsTable,
	subscriptionsTable,
} from '#/server/db/schema/library'
import { usersTable } from '#/server/db/schema/users'
import { getSubscriptions, type User } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import {
	createSubscriptionGroup,
	deleteSubscriptionGroup,
	hasSubscriptionGroup,
	listSubscriptionGroups,
	updateSubscriptionGroup,
} from './subscription-groups'

const { db } = createTestDb()

describe('subscription groups', () => {
	let alice: User
	let bob: User
	let first: string
	let second: string

	/* Alice and Bob both subscribe to the same two channels. */
	beforeEach(async () => {
		const channels = await channelFactory.transient({ db }).createList(2)

		first = channels[0].id
		second = channels[1].id
		alice = await userRowFactory.transient({ db }).create()
		bob = await userRowFactory.transient({ db }).create()

		db.insert(subscriptionsTable)
			.values(
				[alice, bob].flatMap(({ id: userId }) =>
					[first, second].map((channelId) => ({ userId, channelId })),
				),
			)
			.run()
	})

	it('puts a channel in several groups, listed by name', () => {
		const news = createSubscriptionGroup(alice.id, { name: ' News ', channelIds: [first] }, db)
		const food = createSubscriptionGroup(alice.id, { name: 'food', channelIds: [first] }, db)

		expect(listSubscriptionGroups(alice.id, db)).toEqual([
			{ id: food.id, name: 'food', channelIds: [first] },
			{ id: news.id, name: 'News', channelIds: [first] },
		])
	})

	it('renames a group and changes its channels, leaving the ones not named', async () => {
		const third = await channelFactory.transient({ db }).create()

		await subscriptionFactory.transient({ db }).create({ userId: alice.id, channelId: third.id })

		const { id } = createSubscriptionGroup(
			alice.id,
			{ name: 'News', channelIds: [first, second] },
			db,
		)

		const group = updateSubscriptionGroup(
			alice.id,
			{ id, name: 'World', addChannelIds: [third.id, second], removeChannelIds: [first] },
			db,
		)

		expect({ name: group.name, channelIds: group.channelIds.toSorted() }).toEqual({
			name: 'World',
			channelIds: [second, third.id].toSorted(),
		})
	})

	it('changes nothing when one of the channels is not a subscription', () => {
		const { id } = createSubscriptionGroup(alice.id, { name: 'News', channelIds: [first] }, db)

		expect(() =>
			updateSubscriptionGroup(
				alice.id,
				{ id, name: 'World', addChannelIds: [second, 'UCunknown'], removeChannelIds: [first] },
				db,
			),
		).toThrow('You are not subscribed to one of these channels')
		expect(() =>
			createSubscriptionGroup(alice.id, { name: 'Food', channelIds: ['UCunknown'] }, db),
		).toThrow('You are not subscribed to one of these channels')
		expect(listSubscriptionGroups(alice.id, db)).toEqual([
			{ id, name: 'News', channelIds: [first] },
		])
	})

	it('refuses an empty, long or taken name, and lets another account use it', () => {
		const { id } = createSubscriptionGroup(alice.id, { name: 'News' }, db)

		createSubscriptionGroup(alice.id, { name: 'Food' }, db)

		expect(() => createSubscriptionGroup(alice.id, { name: '  ' }, db)).toThrow('Name is required')
		expect(() => createSubscriptionGroup(alice.id, { name: 'x'.repeat(101) }, db)).toThrow(
			'Name too long',
		)
		expect(() => createSubscriptionGroup(alice.id, { name: 'News' }, db)).toThrow('already exists')
		expect(() => updateSubscriptionGroup(alice.id, { id, name: 'Food' }, db)).toThrow(
			'already exists',
		)
		expect(updateSubscriptionGroup(alice.id, { id, name: 'News' }, db).name).toBe('News')
		expect(createSubscriptionGroup(bob.id, { name: 'News' }, db).name).toBe('News')
	})

	it('keeps the subscriptions when a group is deleted', async () => {
		const { id } = createSubscriptionGroup(
			alice.id,
			{ name: 'News', channelIds: [first, second] },
			db,
		)

		deleteSubscriptionGroup(alice.id, id, db)

		const subscriptions = await getSubscriptions(alice, db)

		expect(listSubscriptionGroups(alice.id, db)).toEqual([])
		expect(subscriptions.toSorted()).toEqual([first, second].toSorted())
	})

	it('takes a channel out of its groups on unsubscribe, for that account only', () => {
		for (const { id } of [alice, bob]) {
			createSubscriptionGroup(id, { name: 'News', channelIds: [first, second] }, db)
			createSubscriptionGroup(id, { name: 'World', channelIds: [first] }, db)
		}

		db.delete(subscriptionsTable)
			.where(and(eq(subscriptionsTable.userId, alice.id), eq(subscriptionsTable.channelId, first)))
			.run()

		expect(listSubscriptionGroups(alice.id, db).map(({ channelIds }) => channelIds)).toEqual([
			[second],
			[],
		])
		expect(
			listSubscriptionGroups(bob.id, db).map(({ channelIds }) => channelIds.toSorted()),
		).toEqual([[first, second].toSorted(), [first]])
	})

	it("treats another account's group as missing, and leaves it as it was", () => {
		const group = createSubscriptionGroup(bob.id, { name: 'News', channelIds: [first] }, db)

		expect(hasSubscriptionGroup(alice.id, group.id, db)).toBe(false)
		expect(() =>
			updateSubscriptionGroup(
				alice.id,
				{ id: group.id, name: 'Mine', addChannelIds: [second], removeChannelIds: [first] },
				db,
			),
		).toThrow('Group does not exist')
		expect(() => {
			deleteSubscriptionGroup(alice.id, group.id, db)
		}).toThrow('Group does not exist')
		expect(listSubscriptionGroups(bob.id, db)).toEqual([group])
		expect(listSubscriptionGroups(alice.id, db)).toEqual([])
	})

	it("cannot store a member of one account in another account's group", () => {
		const group = createSubscriptionGroup(bob.id, { name: 'News' }, db)

		expect(() =>
			db
				.insert(subscriptionGroupChannelsTable)
				.values({ groupId: group.id, userId: alice.id, channelId: first })
				.run(),
		).toThrow()
	})

	it('goes with its account', () => {
		const { id } = createSubscriptionGroup(alice.id, { name: 'News', channelIds: [first] }, db)

		db.delete(usersTable).where(eq(usersTable.id, alice.id)).run()

		expect(
			db.select().from(subscriptionGroupsTable).where(eq(subscriptionGroupsTable.id, id)).all(),
		).toEqual([])
		expect(
			db
				.select()
				.from(subscriptionGroupChannelsTable)
				.where(eq(subscriptionGroupChannelsTable.groupId, id))
				.all(),
		).toEqual([])
	})
})
