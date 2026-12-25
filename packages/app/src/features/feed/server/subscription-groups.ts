import { and, eq, inArray, ne } from 'drizzle-orm'

import { UNGROUPED } from '#/features/feed/tabs'
import { db as defaultDb } from '#/server/db'
import { chunks, SQLITE_VAR_LIMIT } from '#/server/db/chunks'
import {
	subscriptionGroupChannelsTable,
	subscriptionGroupsTable,
	subscriptionsTable,
} from '#/server/db/schema/library'
import type { LibraryDb as Db } from '#/server/db/types'
import { HttpError } from '#/server/http'

/*
 * Subscription groups. Every command takes the caller's user id and finds a group only among that
 * user's own, so a missing group and someone else's are the same 404.
 */

/** Longest group name, in characters. */
export const GROUP_NAME_MAX_LENGTH = 100

export interface SubscriptionGroup {
	id: string
	name: string
	channelIds: string[]
}

/** The user's groups with their channels, ordered by name. */
export function listSubscriptionGroups(userId: string, db: Db = defaultDb): SubscriptionGroup[] {
	const groups = db
		.select({ id: subscriptionGroupsTable.id, name: subscriptionGroupsTable.name })
		.from(subscriptionGroupsTable)
		.where(eq(subscriptionGroupsTable.userId, userId))
		.all()

	const members = db
		.select({
			groupId: subscriptionGroupChannelsTable.groupId,
			channelId: subscriptionGroupChannelsTable.channelId,
		})
		.from(subscriptionGroupChannelsTable)
		.where(eq(subscriptionGroupChannelsTable.userId, userId))
		.all()

	const byGroup = Map.groupBy(members, ({ groupId }) => groupId)

	return groups
		.map(({ id, name }) => ({
			id,
			name,
			channelIds: (byGroup.get(id) ?? []).map(({ channelId }) => channelId),
		}))
		.toSorted((a, b) => a.name.localeCompare(b.name))
}

function ownGroup(userId: string, id: string) {
	return and(eq(subscriptionGroupsTable.id, id), eq(subscriptionGroupsTable.userId, userId))
}

function findGroup(userId: string, id: string, db: Db) {
	return db
		.select({ id: subscriptionGroupsTable.id, name: subscriptionGroupsTable.name })
		.from(subscriptionGroupsTable)
		.where(ownGroup(userId, id))
		.get()
}

/** Whether a feed's `group` value names something this user can filter by: `UNGROUPED` or a group of theirs. */
export function hasSubscriptionGroup(userId: string, group: string, db: Db = defaultDb): boolean {
	return group === UNGROUPED || findGroup(userId, group, db) !== undefined
}

function groupNotFound(): HttpError {
	return new HttpError(404, 'GROUP_NOT_FOUND', 'Group does not exist')
}

/** The group as it is stored now; 404 when the user has none with this id. */
function readGroup(userId: string, id: string, db: Db): SubscriptionGroup {
	const group = findGroup(userId, id, db)

	if (group === undefined) {
		throw groupNotFound()
	}

	const members = db
		.select({ channelId: subscriptionGroupChannelsTable.channelId })
		.from(subscriptionGroupChannelsTable)
		.where(
			and(
				eq(subscriptionGroupChannelsTable.groupId, id),
				eq(subscriptionGroupChannelsTable.userId, userId),
			),
		)
		.all()

	return { ...group, channelIds: members.map(({ channelId }) => channelId) }
}

function groupName(value: string): string {
	const name = value.trim()

	if (name === '') {
		throw new HttpError(400, 'INVALID_NAME', 'Name is required')
	}

	if (name.length > GROUP_NAME_MAX_LENGTH) {
		throw new HttpError(400, 'INVALID_NAME', 'Name too long')
	}

	return name
}

function assertNameFree(
	userId: string,
	name: string,
	{ exceptId, db }: { exceptId?: string; db: Db },
): void {
	const taken = db
		.select({ id: subscriptionGroupsTable.id })
		.from(subscriptionGroupsTable)
		.where(
			and(
				eq(subscriptionGroupsTable.userId, userId),
				eq(subscriptionGroupsTable.name, name),
				exceptId === undefined ? undefined : ne(subscriptionGroupsTable.id, exceptId),
			),
		)
		.get()

	if (taken) {
		throw new HttpError(409, 'GROUP_NAME_TAKEN', 'A group with this name already exists')
	}
}

/** Adds channels the user subscribes to; 404 when one of them isn't a subscription. */
function addChannels(
	{ userId, groupId }: { userId: string; groupId: string },
	channelIds: string[],
	db: Db,
): void {
	for (const chunk of chunks([...new Set(channelIds)], SQLITE_VAR_LIMIT)) {
		const subscribed = db
			.select({ channelId: subscriptionsTable.channelId })
			.from(subscriptionsTable)
			.where(
				and(eq(subscriptionsTable.userId, userId), inArray(subscriptionsTable.channelId, chunk)),
			)
			.all()

		if (subscribed.length < chunk.length) {
			throw new HttpError(
				404,
				'SUBSCRIPTION_NOT_FOUND',
				'You are not subscribed to one of these channels',
			)
		}

		db.insert(subscriptionGroupChannelsTable)
			.values(chunk.map((channelId) => ({ groupId, userId, channelId })))
			.onConflictDoNothing()
			.run()
	}
}

/** Creates a group, with its first channels when given. */
export function createSubscriptionGroup(
	userId: string,
	input: { name: string; channelIds?: string[] },
	db: Db = defaultDb,
): SubscriptionGroup {
	const name = groupName(input.name)

	return db.transaction((tx) => {
		assertNameFree(userId, name, { db: tx })

		const group = tx
			.insert(subscriptionGroupsTable)
			.values({ userId, name })
			.returning({ id: subscriptionGroupsTable.id })
			.get()

		addChannels({ userId, groupId: group.id }, input.channelIds ?? [], tx)

		return readGroup(userId, group.id, tx)
	})
}

/**
 * Renames a group and adds or removes channels, all or nothing. Channels are changes rather than
 * the whole list, so two devices editing one group don't undo each other.
 */
export function updateSubscriptionGroup(
	userId: string,
	changes: { id: string; name?: string; addChannelIds?: string[]; removeChannelIds?: string[] },
	db: Db = defaultDb,
): SubscriptionGroup {
	const { id, addChannelIds = [], removeChannelIds = [] } = changes

	return db.transaction((tx) => {
		if (findGroup(userId, id, tx) === undefined) {
			throw groupNotFound()
		}

		if (changes.name !== undefined) {
			const name = groupName(changes.name)

			assertNameFree(userId, name, { exceptId: id, db: tx })
			tx.update(subscriptionGroupsTable).set({ name }).where(ownGroup(userId, id)).run()
		}

		for (const chunk of chunks(removeChannelIds, SQLITE_VAR_LIMIT)) {
			tx.delete(subscriptionGroupChannelsTable)
				.where(
					and(
						eq(subscriptionGroupChannelsTable.groupId, id),
						eq(subscriptionGroupChannelsTable.userId, userId),
						inArray(subscriptionGroupChannelsTable.channelId, chunk),
					),
				)
				.run()
		}

		addChannels({ userId, groupId: id }, addChannelIds, tx)

		return readGroup(userId, id, tx)
	})
}

/** Deletes a group; its channels stay subscribed. */
export function deleteSubscriptionGroup(userId: string, id: string, db: Db = defaultDb): void {
	const deleted = db
		.delete(subscriptionGroupsTable)
		.where(ownGroup(userId, id))
		.returning({ id: subscriptionGroupsTable.id })
		.all()

	if (deleted.length === 0) {
		throw groupNotFound()
	}
}
