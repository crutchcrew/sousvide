import { isNotNull, sql } from 'drizzle-orm'
import {
	check,
	foreignKey,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	unique,
	uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import { alphabets, customAlphabet } from 'nope-id'

import type { Rating } from '#/lib/rating'

import { usersTable } from './users'
import { channelsTable, videosTable } from './youtube'

const id = customAlphabet(`${alphabets.lowercase}${alphabets.numbers}`, 16)

export const subscriptionsTable = sqliteTable(
	'subscriptions',
	{
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		channelId: text()
			.notNull()
			.references(() => channelsTable.id),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.channelId] }),
		// The refresh job only refreshes channels someone is subscribed to.
		index('subscriptions_channel').on(table.channelId),
	],
)

/** A user's own named set of subscriptions. A channel can be in several, or in none ("Ungrouped"). */
export const subscriptionGroupsTable = sqliteTable(
	'subscription_groups',
	{
		id: text().primaryKey().$defaultFn(id),
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [
		unique().on(table.userId, table.name),
		// The target of the members' foreign key, which needs a unique index over both columns.
		unique().on(table.id, table.userId),
	],
)

/**
 * The channels in each group. Both foreign keys carry the user id, so a row can only join a group
 * and a subscription of the same account. Unsubscribing or deleting the group deletes the row;
 * nothing here ever touches a subscription.
 */
export const subscriptionGroupChannelsTable = sqliteTable(
	'subscription_group_channels',
	{
		groupId: text().notNull(),
		userId: text().notNull(),
		channelId: text().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.groupId, table.channelId] }),
		foreignKey({
			name: 'subscription_group_channels_group',
			columns: [table.groupId, table.userId],
			foreignColumns: [subscriptionGroupsTable.id, subscriptionGroupsTable.userId],
		}).onDelete('cascade'),
		foreignKey({
			name: 'subscription_group_channels_subscription',
			columns: [table.userId, table.channelId],
			foreignColumns: [subscriptionsTable.userId, subscriptionsTable.channelId],
		}).onDelete('cascade'),
		// "Is this subscription in any group?" for Ungrouped, and the cascade from `subscriptions`.
		index('subscription_group_channels_user').on(table.userId, table.channelId),
	],
)

/** Built-in playlists every user gets at sign-up. User-created playlists have no kind. */
export const PLAYLIST_KINDS = ['watch_later', 'liked', 'history'] as const

export type PlaylistKind = (typeof PLAYLIST_KINDS)[number]

export const PLAYLIST_PRIVACY = ['public', 'unlisted', 'private'] as const

const SYSTEM_PLAYLISTS = {
	watch_later: { prefix: 'WL', title: 'Watch later' },
	liked: { prefix: 'LL', title: 'Liked videos' },
	history: { prefix: 'HL', title: 'History' },
} as const satisfies Record<PlaylistKind, { prefix: string; title: string }>

/**
 * Built-in playlist ids are derived from the user id (YouTube's own WL/LL/HL prefixes), so lookups
 * go straight to `playlist_videos` without reading `playlists` first. The prefixes are uppercase and
 * generated ids are lowercase, so they can't collide.
 */
export function systemPlaylistId(userId: string, kind: PlaylistKind): string {
	return SYSTEM_PLAYLISTS[kind].prefix + userId
}

/** The `?list=` value that links to the viewer's own built-in playlist. */
export function systemPlaylistPrefix(kind: PlaylistKind): string {
	return SYSTEM_PLAYLISTS[kind].prefix
}

export function systemPlaylistTitle(kind: PlaylistKind): string {
	return SYSTEM_PLAYLISTS[kind].title
}

/** Rows for a new user's built-in playlists. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function systemPlaylists(userId: string) {
	return PLAYLIST_KINDS.map((kind) => ({
		id: systemPlaylistId(userId, kind),
		userId,
		kind,
		title: systemPlaylistTitle(kind),
	}))
}

export const playlistsTable = sqliteTable(
	'playlists',
	{
		id: text().primaryKey().$defaultFn(id),
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		kind: text({ enum: PLAYLIST_KINDS }),
		title: text().notNull(),
		description: text().notNull().default(''),
		/** Built-in playlists are always private. */
		privacy: text({ enum: PLAYLIST_PRIVACY }).notNull().default('private'),
		/** Maintained by triggers on `playlist_videos` (see the migration), never by the app. */
		videoCount: integer().notNull().default(0),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
		/** Bumped by the same triggers whenever a video is added or removed. */
		updatedAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date())
			.$onUpdateFn(() => new Date()),
	},
	(table) => [
		// Re-importing a takeout merges into the playlist with the same title instead of duplicating it.
		unique().on(table.userId, table.title),
		uniqueIndex('playlists_user_kind').on(table.userId, table.kind).where(isNotNull(table.kind)),
	],
)

/**
 * Created `WITHOUT ROWID` by the migration, so rows are stored in primary key order and the table
 * needs no separate primary key index. Drizzle can't declare that, nor the four triggers on this
 * table (`playlist_videos_insert` and `_delete` for `videoCount`, `liked_videos_insert` and
 * `_delete` for the ratings): a migration that recreates the table must write both back, as
 * `playlist_rank` and `playlist_index_id` do.
 */
export const playlistVideosTable = sqliteTable(
	'playlist_videos',
	{
		playlistId: text()
			.notNull()
			.references(() => playlistsTable.id, { onDelete: 'cascade' }),
		videoId: text()
			.notNull()
			.references(() => videosTable.id),
		/**
		 * Sort key: a `fractional-indexing` key, smallest first, so the top of the playlist has the
		 * smallest. A new video gets a key before the first, and a move takes one between its new
		 * neighbours, so no other row is ever renumbered (see `server/playlist-rank.ts`).
		 */
		rank: text().notNull(),
		/**
		 * The entry's own id, the Invidious `indexId`: 63 random bits as 16 uppercase hex digits.
		 * Upstream's is a random non-negative int64, so a client that parses one as such can parse
		 * this too. A move keeps it, and a later entry gets it again only by a 2^-63 chance. The
		 * default is SQL: drizzle writes it into its own inserts, and the raw-SQL writers get it from
		 * the table.
		 */
		indexId: text()
			.notNull()
			.default(sql`(printf('%016X', random() & 0x7FFFFFFFFFFFFFFF))`),
		/** When the video was added: the last watch for history, the like for liked videos. */
		addedAt: integer({ mode: 'timestamp_ms' }).notNull(),
		/** Seconds watched; only set in the history playlist. */
		progress: integer(),
		/** When the position was saved. A later watch can change addedAt without saving a position. */
		progressAt: integer({ mode: 'timestamp_ms' }),
	},
	(table) => [
		primaryKey({ columns: [table.playlistId, table.videoId] }),
		index('playlist_videos_rank').on(table.playlistId, table.rank),
		uniqueIndex('playlist_videos_index_id').on(table.playlistId, table.indexId),
		/*
		 * "Is this video on anyone's playlist?" for cache pruning, and the foreign key check when a
		 * video row is deleted. Without it both scan every user's playlists once per video.
		 */
		index('playlist_videos_video_id').on(table.videoId),
		/*
		 * Most recently added first, for the Watch later and Liked previews of the library overview
		 * (`listPlaylistEntries` with `order: 'addedAt'`). It holds the whole order, ties included,
		 * so a preview reads its few entries off the index instead of sorting the playlist.
		 */
		index('playlist_videos_added_at').on(
			table.playlistId,
			sql`${table.addedAt} DESC`,
			table.rank,
			table.videoId,
		),
	],
)

/**
 * The conflict an insert into `playlist_videos` may ignore: the video is already in the playlist.
 * Left untargeted, `onConflictDoNothing` would also swallow an `indexId` collision and report the
 * video as already there, so a collision throws instead and its transaction rolls back.
 */
export const PLAYLIST_ENTRY_KEY = [playlistVideosTable.playlistId, playlistVideosTable.videoId]

/**
 * A user's local rating of a video; nothing is sent to YouTube. Unrating writes `0` and keeps the
 * row, so "no action" is a stored value. The built-in Liked playlist mirrors the `1` rows: the
 * app writes the playlist when rating, and triggers in the migration write the rating when a row
 * is added to or removed from the Liked playlist by any other path (library UI, Takeout import).
 */
export const videoRatingsTable = sqliteTable(
	'video_ratings',
	{
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		videoId: text()
			.notNull()
			.references(() => videosTable.id),
		value: integer().$type<Rating>().notNull(),
		ratedAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.videoId] }),
		check('video_ratings_value', sql`${table.value} IN (-1, 0, 1)`),
		// "This user's ratings, newest first" for recommendations.
		index('video_ratings_user_rated').on(table.userId, table.ratedAt),
	],
)
