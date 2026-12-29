import { and, asc, eq } from 'drizzle-orm'

import { resolveSponsorBlockPreferences } from '#/lib/sponsorblock'

import type { UserRow } from './auth'
import { getChannelsInfo, type ChannelInfo } from './channel'
import { db } from './db'
import { subscriptionsTable } from './db/schema/library'
import { DEFAULT_PREFERENCES, type Preferences } from './db/schema/users'
import { channelsTable } from './db/schema/youtube'
import type { LibraryDb as Db } from './db/types'

export interface User {
	id: string
	username: string
	/** Friendly display name; null until the user sets one (SET-2). */
	displayName: string | null
	email: string | null
	avatarUrl: string | null
	role: 'user' | 'admin'
	preferences: Preferences
	createdAt: Date
}

/* The stored JSON can hold keys that are no longer preferences (the removed `style`); they must not reach the app. */
function knownPreferences(preferences: Preferences): Partial<Preferences> {
	return Object.fromEntries(
		Object.entries(preferences).filter(([key]) => Object.hasOwn(DEFAULT_PREFERENCES, key)),
	)
}

export function toUser({
	id,
	username,
	displayName,
	email,
	avatarUrl,
	role,
	preferences,
	createdAt,
}: UserRow): User {
	return {
		id,
		username,
		displayName,
		email,
		avatarUrl,
		role,
		createdAt,
		preferences: {
			...DEFAULT_PREFERENCES,
			...knownPreferences(preferences),
			language: preferences.language,
			sponsorblockCategories: resolveSponsorBlockPreferences(preferences.sponsorblockCategories),
		},
	}
}

/** The account fields the app sees: no password hash, preferences or other internals. */
export function publicUser({
	id,
	username,
	displayName,
	email,
	avatarUrl,
	role,
	createdAt,
}: User): PublicUser {
	return { id, username, displayName, email, avatarUrl, role, createdAt: createdAt.toISOString() }
}

export type PublicUser = Pick<
	User,
	'id' | 'username' | 'displayName' | 'email' | 'avatarUrl' | 'role'
> & { createdAt: string }

const BIDI_OVERRIDES = /[\u202A-\u202E\u2066-\u2069]/u

const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}]/u

/** Normalize and validate a profile name; null means the submitted name was invalid. */
export function normalizeDisplayName(value: string): string | null {
	const nfc = value.normalize('NFC')

	if (BIDI_OVERRIDES.test(nfc) || CONTROL_CHARACTERS.test(nfc)) {
		return null
	}

	const normalized = nfc.trim().replaceAll(/\s+/gu, ' ')

	if (normalized.length === 0 || normalized.length > 50) {
		return null
	}

	return normalized
}

interface StoredSubscription {
	channelId: string
	title: string
	subscribedAt: Date
}

export interface Subscription {
	channelId: string
	/** YouTube @handle without the leading "@". */
	handle: string | null
	displayName: string
	avatarUrl: string | null
	subscribedAt: Date
}

async function getStoredSubscriptions(
	userId: string,
	database: Db = db,
): Promise<StoredSubscription[]> {
	return database
		.select({
			channelId: subscriptionsTable.channelId,
			title: channelsTable.title,
			subscribedAt: subscriptionsTable.createdAt,
		})
		.from(subscriptionsTable)
		.innerJoin(channelsTable, eq(channelsTable.id, subscriptionsTable.channelId))
		.where(eq(subscriptionsTable.userId, userId))
		.orderBy(asc(channelsTable.title))
}

/**
 * Channel ids the user is subscribed to, in id order. Stored locally and never sent to YouTube as a list.
 * `db` is injectable for testing without touching the real database.
 */
export async function getSubscriptions(user: User, database: Db = db): Promise<string[]> {
	const subscriptions = await database
		.select({ channelId: subscriptionsTable.channelId })
		.from(subscriptionsTable)
		.where(eq(subscriptionsTable.userId, user.id))
		.orderBy(asc(subscriptionsTable.channelId))

	return subscriptions.map(({ channelId }) => channelId)
}

/**
 * Navigation reads stored channel info; the refresh job keeps it fresh. A channel without
 * metadata yet uses its stored subscription title.
 */
export async function getSubscriptionList(
	user: User,
	database: Db = db,
	fetchInfo?: (id: string) => Promise<ChannelInfo>,
): Promise<Subscription[]> {
	const subscriptions = await getStoredSubscriptions(user.id, database)

	if (subscriptions.length === 0) {
		return []
	}

	const channels = await getChannelsInfo(
		subscriptions.map(({ channelId }) => channelId),
		{ db: database, fetchInfo, fetch: false },
	)

	return subscriptions
		.map(({ channelId, title, subscribedAt }) => {
			const channel = channels.get(channelId)

			return {
				channelId,
				handle: channel?.handle ?? null,
				displayName: channel?.displayName ?? title,
				avatarUrl: channel?.avatarUrl ?? null,
				subscribedAt,
			}
		})
		.toSorted((a, b) => a.displayName.localeCompare(b.displayName))
}

/** Whether the user is subscribed to the channel. Stored locally, never sent to YouTube. */
export async function isSubscribed(user: User, channelId: string): Promise<boolean> {
	const row = db
		.select({ channelId: subscriptionsTable.channelId })
		.from(subscriptionsTable)
		.where(and(eq(subscriptionsTable.userId, user.id), eq(subscriptionsTable.channelId, channelId)))
		.get()

	return row !== undefined
}
