import { customType, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { alphabets, customAlphabet } from 'nope-id'

import type { ColorScheme } from '../../../lib/appearance'
import { type MinimumQuality, type QualityPreference } from '../../../lib/quality-preferences'
import {
	resolveSponsorBlockPreferences,
	type SponsorBlockPreferences,
} from '../../../lib/sponsorblock'
import type { StepId, StepOutcome } from '../../../lib/welcome-steps'

const id = customAlphabet(`${alphabets.lowercase}${alphabets.numbers}`, 16)

export interface Preferences {
	autoplay: boolean
	playbackDiagnostics: boolean
	/** Preferred video height such as "1080p"; "auto" lets the player adapt. */
	quality: QualityPreference
	/** Preferred maximum video height on a cellular connection. */
	cellularQuality: QualityPreference
	/** Lowest video height the player may offer when a compatible representation exists. */
	minimumQuality: MinimumQuality
	speed: number
	/** 0–100. */
	volume: number
	/** Caption languages in order of preference; empty turns captions off. */
	captions: string[]
	relatedVideos: boolean
	/** Record watched videos in the history playlist. */
	watchHistory: boolean
	/** Resume videos where the user left off. */
	savePlayerPosition: boolean
	/** Seconds the left/right arrow keys skip in the player; 5–60 in steps of 5. */
	seekStep: number
	/** Letter, digit and punctuation keys control the player; the other keys always do (WCAG 2.1.4). */
	keyboardShortcuts: boolean
	/** Show Return YouTube Dislike counts on the dislike button (when the instance offers them). */
	showDislikes: boolean
	/** Use SponsorBlock segments in the player (when the instance offers them). */
	sponsorblock: boolean
	/** Keep SponsorBlock segments off the seek bar until it is hovered, focused or dragged. */
	sponsorblockSegmentsOnHover: boolean
	/** Whether the player draws and prompts for each SponsorBlock category; `toUser` fills categories the row lacks. */
	sponsorblockCategories: SponsorBlockPreferences
	/** Show the titles DeArrow users voted for (when the instance offers them). */
	dearrowTitles: boolean
	/** Show the thumbnails DeArrow users voted for (when the instance has a thumbnail server). */
	dearrowThumbnails: boolean
	/** Keep an original that DeArrow's casual votes call fine. */
	dearrowCasual: boolean
	colorScheme: ColorScheme
	/**
	 * The interface language as a BCP 47 tag; absent, it follows the browser. Not in `DEFAULT_PREFERENCES`,
	 * which is the column's SQL default: a new key there rebuilds the table.
	 */
	language?: string
	defaultHome: 'home' | 'subscriptions' | 'playlists' | 'history'
	/** The first-sign-in flow (`/welcome`) was finished or skipped; it is shown only until then. */
	onboarded: boolean
	/* Kinds of video the home feed may recommend (subscriptions are never filtered). */
	recommendVods: boolean
	recommendLive: boolean
	recommendStations: boolean
	/** Keep AiSList channels out of recommendations; only applies while the instance has `SOUSVIDE_ENABLE_AISLIST` on. */
	hideAiChannels: boolean
	/** Leave watched videos out of the subscriptions feed (what counts as watched: `isWatched`). */
	hideWatched: boolean
	/** Suggest searches while typing, which sends the unfinished query to YouTube. */
	searchSuggestions: boolean
}

/** How far the user got through the first-sign-in flow; the completion flag stays `Preferences.onboarded`. */
export interface OnboardingProgress {
	outcomes: Partial<Record<StepId, StepOutcome>>
}

export {
	MINIMUM_QUALITIES,
	QUALITY_PREFERENCES,
	type MinimumQuality,
	type QualityPreference,
} from '../../../lib/quality-preferences'

export const DEFAULT_PREFERENCES: Preferences = {
	autoplay: false,
	playbackDiagnostics: false,
	quality: 'auto',
	cellularQuality: 'auto',
	minimumQuality: '144p',
	speed: 1,
	volume: 100,
	captions: [],
	relatedVideos: true,
	watchHistory: true,
	savePlayerPosition: true,
	seekStep: 10,
	keyboardShortcuts: true,
	showDislikes: true,
	sponsorblock: true,
	sponsorblockSegmentsOnHover: false,
	sponsorblockCategories: resolveSponsorBlockPreferences(),
	dearrowTitles: true,
	dearrowThumbnails: true,
	dearrowCasual: false,
	colorScheme: 'system',
	defaultHome: 'home',
	onboarded: false,
	recommendVods: true,
	recommendLive: false,
	recommendStations: true,
	hideAiChannels: true,
	hideWatched: false,
	searchSuggestions: true,
}

export const usersTable = sqliteTable(
	'users',
	{
		id: text().primaryKey().$defaultFn(id),
		username: text().notNull().unique(),
		passwordHash: text().notNull(),
		displayName: text(),
		email: text(),
		/**
		 * `/avatars/<id>/<etag>.webp` while the user has a `user_avatars` row, null otherwise. Kept in
		 * step with that table so every page renders the header from the cached user with no join.
		 */
		avatarUrl: text(),
		/** `admin` can create invites and is protected from deleting the last admin account. */
		role: text().$type<'user' | 'admin'>().notNull().default('user'),
		/** Stored in full at sign-up; read through `getPreferences`, which fills keys added since. */
		preferences: text({ mode: 'json' }).$type<Preferences>().notNull().default(DEFAULT_PREFERENCES),
		/** Uploads published after this count as notifications (null: never checked). */
		notificationsSeenAt: integer({ mode: 'timestamp_ms' }),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
		updatedAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date())
			.$onUpdateFn(() => new Date()),
		/**
		 * What happened to each step of `/welcome`, so a reload resumes at the first unfinished one. Null
		 * until a step is recorded. Written only by the welcome flow, never by the preferences API.
		 */
		onboarding: text({ mode: 'json' }).$type<OnboardingProgress>(),
	},
	(table) => [uniqueIndex('users_email_unique').on(table.email)],
)

/** A raw blob column; bun:sqlite reads and writes it as `Uint8Array`, so nothing goes through `Buffer`. */
const bytes = customType<{ data: Uint8Array<ArrayBuffer>; driverData: Uint8Array<ArrayBuffer> }>({
	dataType: () => 'blob',
})

/**
 * The user's avatar, re-encoded to WebP on upload or Gravatar import (decision D3). Two sizes are
 * kept so the serving route never re-encodes. Deleting the user cascades here.
 */
export const userAvatarsTable = sqliteTable('user_avatars', {
	userId: text()
		.primaryKey()
		.references(() => usersTable.id, { onDelete: 'cascade' }),
	source: text().$type<'upload' | 'gravatar'>().notNull(),
	/** Hash of the large image; part of the serving URL, so browsers may cache the file forever. */
	etag: text().notNull(),
	/** 256 px square WebP. */
	large: bytes().notNull(),
	/** 64 px square WebP, for the header and lists. */
	small: bytes().notNull(),
	updatedAt: integer({ mode: 'timestamp_ms' })
		.notNull()
		.$defaultFn(() => new Date())
		.$onUpdateFn(() => new Date()),
})

export const sessionsTable = sqliteTable(
	'sessions',
	{
		/** Random 128-bit id carried in the access token's `sid` claim; it is not a secret. */
		id: text().primaryKey(),
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		/** Absolute expiry; the idle expiry is `lastUsedAt` plus the idle TTL. */
		expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
		/** Last refresh-token rotation (null for sessions that never rotated). */
		lastUsedAt: integer({ mode: 'timestamp_ms' }),
		/** Set when the session family is revoked (sign-out, reuse detection). */
		revokedAt: integer({ mode: 'timestamp_ms' }),
		/** Short summary such as "Firefox on macOS", never the raw header. */
		userAgent: text(),
		/** Which kind of client holds the session; decides its lifetimes. */
		client: text().$type<'web' | 'ios' | 'tvos'>().notNull().default('web'),
		/** Name the app sent when it signed in, such as "Paul's iPhone". */
		deviceName: text(),
		appVersion: text(),
	},
	(table) => [index('sessions_user_idx').on(table.userId)],
)

export const apiTokensTable = sqliteTable(
	'api_tokens',
	{
		id: text().primaryKey().$defaultFn(id),
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		/** Only SHA-256 is persisted; the opaque credential is shown once. */
		hash: text().notNull().unique(),
		scopes: text({ mode: 'json' }).$type<string[]>().notNull(),
		label: text().notNull(),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
		lastUsedAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
		expiresAt: integer({ mode: 'timestamp_ms' }),
		revokedAt: integer({ mode: 'timestamp_ms' }),
	},
	(table) => [index('api_tokens_user_idx').on(table.userId)],
)

export const refreshTokensTable = sqliteTable(
	'refresh_tokens',
	{
		/** SHA-256 of the refresh token. */
		hash: text().primaryKey(),
		sessionId: text()
			.notNull()
			.references(() => sessionsTable.id, { onDelete: 'cascade' }),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
		/** Null until the token is exchanged for the next one. */
		rotatedAt: integer({ mode: 'timestamp_ms' }),
	},
	(table) => [index('refresh_tokens_session_idx').on(table.sessionId)],
)

export const invitesTable = sqliteTable('invites', {
	/**
	 * Keyed hash of a six-letter invite code (HMAC-SHA-256, see `server/invites.ts`), or SHA-256 of an older
	 * 22-character token, so a leaked database can't be used to register.
	 */
	codeHash: text().primaryKey(),
	createdBy: text().references(() => usersTable.id, { onDelete: 'set null' }),
	usedBy: text().references(() => usersTable.id, { onDelete: 'set null' }),
	createdAt: integer({ mode: 'timestamp_ms' })
		.notNull()
		.$defaultFn(() => new Date()),
	expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
	/** Null until the invite is redeemed. */
	usedAt: integer({ mode: 'timestamp_ms' }),
})
