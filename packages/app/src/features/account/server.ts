import { invariant } from '@crutchcrew/invariant'
import { and, eq } from 'drizzle-orm'

import { EMAIL_ERRORS, isEmailTakenError } from '#/lib/email'
import { resolveSponsorBlockPreferences } from '#/lib/sponsorblock'
import { basicAuth } from '#/server/auth/invidious/basic-cache'
import { tokenCache } from '#/server/auth/invidious/token-cache'
import { userCache } from '#/server/auth/user-cache'
import { getChannelInfo } from '#/server/channel'
import { db } from '#/server/db'
import { playlistsTable, playlistVideosTable, subscriptionsTable } from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES, usersTable, type Preferences } from '#/server/db/schema/users'
import { channelsTable } from '#/server/db/schema/youtube'
import type { LibraryDb } from '#/server/db/types'
import { HttpError } from '#/server/http'
import type { Subscription, User } from '#/server/user'

/** The stored preferences with the keys added since they were saved filled in, as `toUser` reads them. */
function toStoredPreferences(stored: Preferences): Preferences {
	return {
		...DEFAULT_PREFERENCES,
		...stored,
		sponsorblockCategories: resolveSponsorBlockPreferences(stored.sponsorblockCategories),
	}
}

export async function setProfile(
	userId: string,
	displayName: string | null,
	email: string | null,
): Promise<void> {
	try {
		await db.update(usersTable).set({ displayName, email }).where(eq(usersTable.id, userId))
	} catch (error) {
		if (error instanceof Error && isEmailTakenError(error)) {
			throw new HttpError(400, 'EMAIL_IS_ALREADY_TAKEN', EMAIL_ERRORS.EMAIL_IS_ALREADY_TAKEN)
		}

		throw error
	}

	userCache.delete(userId)
}

/**
 * Merges what `derive` returns for the preferences stored for the user and returns the result. The stored row
 * is read and written in one immediate transaction, never merged from the `user` the request loaded
 * earlier: another request (the theme switch, a step of the welcome flow, the onboarding marker)
 * may have saved since, and merging a stale snapshot would undo it. `derive` sees the stored
 * preferences, for values built on them.
 */
export async function updatePreferences(
	user: User,
	derive: (stored: Preferences) => Partial<Preferences>,
): Promise<Preferences> {
	const preferences = db.transaction(
		(tx) => {
			const row = tx
				.select({ preferences: usersTable.preferences })
				.from(usersTable)
				.where(eq(usersTable.id, user.id))
				.get()

			// A deleted account has nothing to update; the request's own snapshot is all there is.
			const stored = row === undefined ? user.preferences : toStoredPreferences(row.preferences)
			const requested = derive(stored)

			/* Only real preferences are stored: a form may post flat helper fields that fold into one (SponsorBlock). */
			const known = Object.fromEntries(
				Object.entries(requested).filter(([key]) => Object.hasOwn(DEFAULT_PREFERENCES, key)),
			)

			const merged = { ...stored, ...known }
			tx.update(usersTable).set({ preferences: merged }).where(eq(usersTable.id, user.id)).run()

			return merged
		},
		{ behavior: 'immediate' },
	)

	userCache.delete(user.id)

	return preferences
}

export type PublicPreferences = Pick<
	Preferences,
	| 'autoplay'
	| 'playbackDiagnostics'
	| 'seekStep'
	| 'keyboardShortcuts'
	| 'showDislikes'
	| 'sponsorblock'
	| 'sponsorblockSegmentsOnHover'
	| 'sponsorblockCategories'
	| 'dearrowTitles'
	| 'dearrowThumbnails'
	| 'dearrowCasual'
	| 'quality'
	| 'cellularQuality'
	| 'minimumQuality'
	| 'colorScheme'
	| 'recommendVods'
	| 'recommendLive'
	| 'recommendStations'
	| 'hideAiChannels'
	| 'watchHistory'
	| 'savePlayerPosition'
	| 'hideWatched'
	| 'searchSuggestions'
	| 'onboarded'
	| 'captions'
	| 'speed'
>

/**
 * The preferences an app client needs, as `PATCH /api/account/preferences` answers them and
 * `GET /api/account` reports them: the web settings forms and the native app read one shape.
 */
export function publicPreferences(preferences: Preferences): PublicPreferences {
	return {
		autoplay: preferences.autoplay,
		playbackDiagnostics: preferences.playbackDiagnostics,
		seekStep: preferences.seekStep,
		keyboardShortcuts: preferences.keyboardShortcuts,
		showDislikes: preferences.showDislikes,
		sponsorblock: preferences.sponsorblock,
		sponsorblockSegmentsOnHover: preferences.sponsorblockSegmentsOnHover,
		sponsorblockCategories: preferences.sponsorblockCategories,
		dearrowTitles: preferences.dearrowTitles,
		dearrowThumbnails: preferences.dearrowThumbnails,
		dearrowCasual: preferences.dearrowCasual,
		quality: preferences.quality,
		cellularQuality: preferences.cellularQuality,
		minimumQuality: preferences.minimumQuality,
		colorScheme: preferences.colorScheme,
		recommendVods: preferences.recommendVods,
		recommendLive: preferences.recommendLive,
		recommendStations: preferences.recommendStations,
		hideAiChannels: preferences.hideAiChannels,
		watchHistory: preferences.watchHistory,
		savePlayerPosition: preferences.savePlayerPosition,
		hideWatched: preferences.hideWatched,
		searchSuggestions: preferences.searchSuggestions,
		onboarded: preferences.onboarded,
		captions: preferences.captions,
		speed: preferences.speed,
	}
}

/** Merges `changes` into the stored preferences; see `updatePreferences`. */
export async function setPreferences(
	user: User,
	changes: Partial<Preferences>,
): Promise<Preferences> {
	const preferences = await updatePreferences(user, () => changes)

	return preferences
}

/** Refuses (`LAST_ADMIN`) to remove the only admin, since nobody could create invites afterwards. */
export function assertNotLastAdmin(database: LibraryDb, userId: string): void {
	const admins = database
		.select({ id: usersTable.id })
		.from(usersTable)
		.where(eq(usersTable.role, 'admin'))
		.all()

	if (admins.length === 1 && admins[0].id === userId) {
		throw new HttpError(400, 'LAST_ADMIN', 'Promote another admin before deleting this account')
	}
}

/** Deletes the account's library rows and user record atomically; foreign keys cascade sessions. */
export async function deleteAccount(userId: string): Promise<void> {
	db.transaction((tx) => {
		assertNotLastAdmin(tx, userId)

		const playlists = tx
			.select({ id: playlistsTable.id })
			.from(playlistsTable)
			.where(eq(playlistsTable.userId, userId))
			.all()

		for (const playlist of playlists) {
			tx.delete(playlistVideosTable).where(eq(playlistVideosTable.playlistId, playlist.id)).run()
		}

		tx.delete(subscriptionsTable).where(eq(subscriptionsTable.userId, userId)).run()
		tx.delete(playlistsTable).where(eq(playlistsTable.userId, userId)).run()
		tx.delete(usersTable).where(eq(usersTable.id, userId)).run()
	})
	userCache.delete(userId)
	tokenCache.deleteUser(userId)
	basicAuth.deleteUser(userId)
}

/**
 * Subscribes the user to the channel, refreshing the shared channel row with its current metadata.
 * Idempotent: a repeat answers the subscription as it already was, with the first `subscribedAt`.
 */
export async function subscribeToChannel(user: User, channelId: string): Promise<Subscription> {
	const { displayName, handle, avatarUrl } = await getChannelInfo(channelId)
	const channel = { title: displayName, handle, avatarUrl }
	const subscription = { userId: user.id, channelId }

	const stored = db.transaction((tx) => {
		tx.insert(channelsTable)
			.values({ id: channelId, ...channel })
			.onConflictDoUpdate({ target: channelsTable.id, set: channel })
			.run()
		tx.insert(subscriptionsTable).values(subscription).onConflictDoNothing().run()

		return tx
			.select({ subscribedAt: subscriptionsTable.createdAt })
			.from(subscriptionsTable)
			.where(
				and(eq(subscriptionsTable.userId, user.id), eq(subscriptionsTable.channelId, channelId)),
			)
			.get()
	})

	invariant(stored, 'The subscription row exists after its insert')

	return { channelId, handle, displayName, avatarUrl, subscribedAt: stored.subscribedAt }
}

export async function unsubscribeFromChannel(user: User, channelId: string): Promise<void> {
	await db
		.delete(subscriptionsTable)
		.where(and(eq(subscriptionsTable.userId, user.id), eq(subscriptionsTable.channelId, channelId)))
}
