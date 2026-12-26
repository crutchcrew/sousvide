import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm'

import type { VideoCardData } from '#/lib/video-card'
import { db as defaultDb } from '#/server/db'
import {
	feedEventsTable,
	feedMetricsDailyTable,
	positionBucket,
	type FeedSource,
} from '#/server/db/schema/feed'
import type { User } from '#/server/user'

type Db = typeof defaultDb

/** Unix day number for a given timestamp (ms). */
function dayKey(tsMs: number): number {
	return Math.floor(tsMs / 86_400_000)
}

/**
 * Whether the feed may learn from what this user is shown and opens. Off with watch history: then
 * nothing about their browsing is kept, not even in the anonymous daily totals.
 */
function recordsActivity(user: User): boolean {
	return user.preferences.watchHistory
}

/**
 * Records one batch of impressions for a home-feed render; nothing when the user keeps no history.
 * Called fire-and-forget from the home feed; errors are logged, never rethrown.
 */
export async function recordImpressions(
	user: User,
	feed: { video: VideoCardData; source: FeedSource }[],
	db: Db = defaultDb,
): Promise<void> {
	if (feed.length === 0 || !recordsActivity(user)) {
		return
	}

	const now = new Date()
	const day = dayKey(now.getTime())

	// Bucket by source+bucket for the daily upsert.
	const bucketCounts = new Map<string, number>()

	const eventRows = feed.map(({ video, source }, position) => {
		const bucket = positionBucket(position)
		const key = `${source}:${bucket}`
		bucketCounts.set(key, (bucketCounts.get(key) ?? 0) + 1)

		return {
			userId: user.id,
			videoId: video.id,
			channelId: video.channel.id ?? '',
			source,
			position,
			shownAt: now,
		}
	})

	db.transaction((tx) => {
		tx.insert(feedEventsTable).values(eventRows).run()

		for (const [key, count] of bucketCounts) {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const [source, bucketStr] = key.split(':') as [FeedSource, string]
			const bucket = Number(bucketStr)
			tx.insert(feedMetricsDailyTable)
				.values({ day, source, positionBucket: bucket, impressions: count, clicks: 0 })
				.onConflictDoUpdate({
					target: [
						feedMetricsDailyTable.day,
						feedMetricsDailyTable.source,
						feedMetricsDailyTable.positionBucket,
					],
					set: {
						impressions: sql`${feedMetricsDailyTable.impressions} + ${count}`,
					},
				})
				.run()
		}
	})
}

/**
 * Records a click on a feed video: sets `clickedAt` on the user's latest unclicked impression
 * for that video and increments the daily clicks counter. Nothing when the user keeps no history.
 * Returns true when an impression row was found and updated.
 */
export async function recordClick(
	user: User,
	videoId: string,
	db: Db = defaultDb,
): Promise<boolean> {
	if (!recordsActivity(user)) {
		return false
	}

	const userId = user.id

	// Find the latest unclicked impression for this user+video.
	const row = db
		.select({
			id: feedEventsTable.id,
			source: feedEventsTable.source,
			position: feedEventsTable.position,
			shownAt: feedEventsTable.shownAt,
		})
		.from(feedEventsTable)
		.where(
			and(
				eq(feedEventsTable.userId, userId),
				eq(feedEventsTable.videoId, videoId),
				isNull(feedEventsTable.clickedAt),
			),
		)
		.orderBy(desc(feedEventsTable.shownAt))
		.get()

	if (row === undefined) {
		return false
	}

	const now = new Date()
	const day = dayKey(row.shownAt instanceof Date ? row.shownAt.getTime() : Number(row.shownAt))
	const bucket = positionBucket(row.position)

	db.transaction((tx) => {
		tx.update(feedEventsTable).set({ clickedAt: now }).where(eq(feedEventsTable.id, row.id)).run()
		tx.insert(feedMetricsDailyTable)
			.values({ day, source: row.source, positionBucket: bucket, impressions: 0, clicks: 1 })
			.onConflictDoUpdate({
				target: [
					feedMetricsDailyTable.day,
					feedMetricsDailyTable.source,
					feedMetricsDailyTable.positionBucket,
				],
				set: { clicks: sql`${feedMetricsDailyTable.clicks} + 1` },
			})
			.run()
	})

	return true
}

/** Whether the home feed holds any record of what it showed this user, so history has something to clear. */
export function hasFeedEvents(userId: string, db: Db = defaultDb): boolean {
	return (
		db
			.select({ id: feedEventsTable.id })
			.from(feedEventsTable)
			.where(eq(feedEventsTable.userId, userId))
			.limit(1)
			.get() !== undefined
	)
}

/**
 * Per-source CTR from the last 30 days, for the adaptive ratio.
 * Returns { subCTR, recCTR } — both may be 0 when there's no data.
 */
export async function sourceCtr(
	userId: string,
	db: Db = defaultDb,
): Promise<{ subImpressions: number; recImpressions: number; subCTR: number; recCTR: number }> {
	const cutoff = new Date(Date.now() - 30 * 86_400_000)

	const rows = await db
		.select({
			source: feedEventsTable.source,
			impressions: sql<number>`count(*)`.mapWith(Number),
			clicks:
				sql<number>`sum(case when ${feedEventsTable.clickedAt} is not null then 1 else 0 end)`.mapWith(
					Number,
				),
		})
		.from(feedEventsTable)
		.where(and(eq(feedEventsTable.userId, userId), gte(feedEventsTable.shownAt, cutoff)))
		.groupBy(feedEventsTable.source)

	let subImpressions = 0,
		subClicks = 0,
		recImpressions = 0,
		recClicks = 0

	for (const row of rows) {
		if (row.source === 'subscription') {
			subImpressions = row.impressions
			subClicks = row.clicks
		} else {
			recImpressions = row.impressions
			recClicks = row.clicks
		}
	}

	return {
		subImpressions,
		recImpressions,
		subCTR: subImpressions > 0 ? subClicks / subImpressions : 0,
		recCTR: recImpressions > 0 ? recClicks / recImpressions : 0,
	}
}

/**
 * Channel ids from the recommendation half that have ≥3 impressions and 0 clicks
 * in the last 30 days for this user. These "skipped channels" rest: they only fill a feed that has
 * nothing else left to show.
 */
export async function skippedChannels(userId: string, db: Db = defaultDb): Promise<Set<string>> {
	const cutoff = new Date(Date.now() - 30 * 86_400_000)

	const rows = await db
		.select({
			channelId: feedEventsTable.channelId,
			impressions: sql<number>`count(*)`.mapWith(Number),
			clicks:
				sql<number>`sum(case when ${feedEventsTable.clickedAt} is not null then 1 else 0 end)`.mapWith(
					Number,
				),
		})
		.from(feedEventsTable)
		.where(
			and(
				eq(feedEventsTable.userId, userId),
				eq(feedEventsTable.source, 'recommendation'),
				gte(feedEventsTable.shownAt, cutoff),
			),
		)
		.groupBy(feedEventsTable.channelId)

	return new Set(rows.filter((r) => r.impressions >= 3 && r.clicks === 0).map((r) => r.channelId))
}
