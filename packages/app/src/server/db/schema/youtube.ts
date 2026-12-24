import { isNull } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { VIDEO_TYPES } from '../../../lib/video-type'

/**
 * Public YouTube data shared by every user: one row per channel and per video we have seen, whether
 * through a channel refresh, someone's history or a playlist import.
 */

export const channelsTable = sqliteTable(
	'channels',
	{
		/** YouTube channel id (`UC…`). */
		id: text().primaryKey(),
		title: text().notNull(),
		/** @handle without the leading "@". */
		handle: text(),
		/** Google-hosted URL, not yet proxied. */
		avatarUrl: text(),
		deleted: integer({ mode: 'boolean' }).notNull().default(false),
		/**
		 * Whether the channel has a live streams tab. Null = unknown (DATA-2 fetches the tab to find
		 * out); true/false avoids the fetch for channels that never stream.
		 */
		hasStreams: integer({ mode: 'boolean' }),
		/** Last time the uploads were fetched; the refresh job picks the oldest first. */
		refreshedAt: integer({ mode: 'timestamp_ms' }),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [index('channels_refreshed_at').on(table.refreshedAt)],
)

export { VIDEO_TYPES, type VideoType } from '../../../lib/video-type'

export const videosTable = sqliteTable(
	'videos',
	{
		id: text().primaryKey(),
		/** Null for stubs known only by id, such as playlist entries from a takeout. */
		channelId: text().references(() => channelsTable.id),
		title: text(),
		/** Seconds. */
		duration: integer(),
		views: integer(),
		type: text({ enum: VIDEO_TYPES }).notNull().default('video'),
		publishedAt: integer({ mode: 'timestamp_ms' }),
		/** Start of an upcoming premiere or stream. */
		scheduledAt: integer({ mode: 'timestamp_ms' }),
		/** Actual start of a live stream. */
		startedAt: integer({ mode: 'timestamp_ms' }),
		/** Playable by paying channel members only; metadata is still public. */
		membersOnly: integer({ mode: 'boolean' }).notNull().default(false),
		/** Deleted, private or taken down. The row stays so playlists keep the entry. */
		unavailable: integer({ mode: 'boolean' }).notNull().default(false),
		/**
		 * Playable by link but no longer listed by its channel, such as the first copy of a video that
		 * was uploaded again. Playlists and history keep it; feeds leave it out.
		 */
		unlisted: integer({ mode: 'boolean' }).notNull().default(false),
		/** Last fetch from YouTube; null marks a stub the refresh job still has to fill in. */
		updatedAt: integer({ mode: 'timestamp_ms' }),
	},
	(table) => [
		index('videos_channel_published_at').on(table.channelId, table.publishedAt),
		/* Lets the per-type subscription scans (VODs, live) seek instead of walking every video. */
		index('videos_channel_type_published_at').on(table.channelId, table.type, table.publishedAt),
		index('videos_stub').on(table.id).where(isNull(table.updatedAt)),
	],
)

/** Watch page details, kept apart so `videos` rows stay narrow. Safe to prune past a TTL. */
export const videoDetailsTable = sqliteTable(
	'video_details',
	{
		videoId: text()
			.primaryKey()
			.references(() => videosTable.id, { onDelete: 'cascade' }),
		description: text().notNull().default(''),
		/** Other watch page data without a column of its own. */
		// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
		info: text({ mode: 'json' }).$type<Record<string, unknown>>(),
		fetchedAt: integer({ mode: 'timestamp_ms' }).notNull(),
	},
	(table) => [index('video_details_fetched_at').on(table.fetchedAt)],
)
