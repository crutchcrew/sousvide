import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { usersTable } from './users'
import { videosTable } from './youtube'

export const FEED_SOURCES = ['subscription', 'recommendation'] as const

export type FeedSource = (typeof FEED_SOURCES)[number]

/** Subscription snapshot and build time for a pool served across restarts and during rebuilds. */
export const feedRecommendationPoolsTable = sqliteTable('feed_recommendation_pools', {
	userId: text()
		.primaryKey()
		.references(() => usersTable.id, { onDelete: 'cascade' }),
	signature: text().notNull(),
	builtAt: integer({ mode: 'timestamp_ms' }).notNull(),
})

/** Cached scores; pruning an unreferenced video deliberately removes it from the pool too. */
export const feedRecommendationsTable = sqliteTable(
	'feed_recommendations',
	{
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		videoId: text()
			.notNull()
			.references(() => videosTable.id, { onDelete: 'cascade' }),
		score: real().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.videoId] }),
		// For the cascade when a video is deleted (`cache-prune`, audit 22), which otherwise scans the
		// whole table once per video.
		index('feed_recommendations_video_id').on(table.videoId),
	],
)

/** Position bucket for daily metrics: 0 = positions 0-3, 1 = positions 4-11, 2 = positions 12+. */
export function positionBucket(position: number): number {
	if (position <= 3) {
		return 0
	}

	if (position <= 11) {
		return 1
	}

	return 2
}

/**
 * One row per impression (video shown on the home feed). Rows older than 30 days are pruned daily.
 * Clicks are recorded by setting `clickedAt` in the same row.
 */
export const feedEventsTable = sqliteTable(
	'feed_events',
	{
		id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		videoId: text().notNull(),
		channelId: text().notNull(),
		source: text({ enum: FEED_SOURCES }).notNull(),
		position: integer().notNull(),
		shownAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
		clickedAt: integer({ mode: 'timestamp_ms' }),
	},
	(table) => [
		index('feed_events_user_shown').on(table.userId, table.shownAt),
		index('feed_events_user_channel').on(table.userId, table.channelId, table.shownAt),
		index('feed_events_click').on(table.userId, table.videoId, table.shownAt),
		/*
		 * Covers the `skippedChannels` aggregate in `features/feed/server/metrics.ts` (it reads
		 * `clickedAt`), so it never touches the table or a temp B-tree.
		 */
		index('feed_events_skipped_channels_clicked').on(
			table.userId,
			table.source,
			table.channelId,
			table.shownAt,
			table.clickedAt,
		),
		/*
		 * Covers the `sourceCtr` aggregate: `source` leads so GROUP BY reads in index order, and
		 * `clickedAt` keeps it off the table. `(userId, shownAt, source, clickedAt)` is covering too
		 * but needs a temp B-tree and measured much slower.
		 */
		index('feed_events_source_ctr').on(table.userId, table.source, table.shownAt, table.clickedAt),
	],
)

/**
 * Instance-wide daily aggregates. No user id — only counts, no PII.
 * Upserted (counter increment) in the same transaction as the feed_events insert.
 * PK is (day, source, positionBucket).
 */
export const feedMetricsDailyTable = sqliteTable(
	'feed_metrics_daily',
	{
		day: integer().notNull(),
		source: text({ enum: FEED_SOURCES }).notNull(),
		positionBucket: integer().notNull(),
		impressions: integer().notNull().default(0),
		clicks: integer().notNull().default(0),
	},
	(table) => [primaryKey({ columns: [table.day, table.source, table.positionBucket] })],
)

export const FEED_FEEDBACK_KINDS = ['video', 'channel'] as const

export type FeedFeedbackKind = (typeof FEED_FEEDBACK_KINDS)[number]

/**
 * "Not interested" (kind=video) and "Don't recommend channel" (kind=channel) entries.
 * Applied at sample time in fetchFeed — exclusion takes effect on the next page refresh.
 */
export const feedFeedbackTable = sqliteTable(
	'feed_feedback',
	{
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		kind: text({ enum: FEED_FEEDBACK_KINDS }).notNull(),
		targetId: text().notNull(),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [primaryKey({ columns: [table.userId, table.kind, table.targetId] })],
)

/**
 * Videos the user hid from their own feeds and lists. Separate from `feed_feedback`: hiding is
 * never a recommendation signal, so nothing in the recommendation pool or seeds reads this table.
 */
export const hiddenVideosTable = sqliteTable(
	'hidden_videos',
	{
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		videoId: text().notNull(),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [primaryKey({ columns: [table.userId, table.videoId] })],
)

/**
 * Channels the user hid. The user stays subscribed; the channel's videos leave the main
 * subscription feed and the recommendations, and show in Subscriptions → Hidden.
 */
export const hiddenChannelsTable = sqliteTable(
	'hidden_channels',
	{
		userId: text()
			.notNull()
			.references(() => usersTable.id, { onDelete: 'cascade' }),
		channelId: text().notNull(),
		createdAt: integer({ mode: 'timestamp_ms' })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [primaryKey({ columns: [table.userId, table.channelId] })],
)
