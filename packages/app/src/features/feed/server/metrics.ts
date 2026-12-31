import { invariant } from '@crutchcrew/invariant'
import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm'

import type { VideoCardData } from '#/lib/video-card'
import { db as defaultDb } from '#/server/db'
import {
	feedEventsTable,
	feedMetricsDailyTable,
	positionBucket,
	type FeedSource,
} from '#/server/db/schema/feed'
import { onShutdown } from '#/server/lifecycle'
import type { User } from '#/server/user'

type Db = typeof defaultDb

const pendingImpressions = new Set<() => void>()

onShutdown(() => {
	for (const flush of pendingImpressions) {
		flush()
	}
})

/** Lets the feed render before SQLite writes, while keeping reloads aware of the previous batch. */
export function scheduleImpressions(
	user: User,
	feed: { video: VideoCardData; source: FeedSource }[],
	db: Db = defaultDb,
): void {
	if (feed.length === 0 || !recordsActivity(user)) {
		return
	}

	const shownAt = new Date()
	const timer = setTimeout(flush, 50)

	function flush() {
		clearTimeout(timer)
		pendingImpressions.delete(flush)

		try {
			writeImpressions(user, feed, { db, now: shownAt })
		} catch (error) {
			invariant.error('[feed] recordImpressions failed:', error)
		}
	}

	pendingImpressions.add(flush)
}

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
 */
export async function recordImpressions(
	user: User,
	feed: { video: VideoCardData; source: FeedSource }[],
	db: Db = defaultDb,
): Promise<void> {
	writeImpressions(user, feed, { db, now: new Date() })
}

function writeImpressions(
	user: User,
	feed: { video: VideoCardData; source: FeedSource }[],
	{ db, now }: { db: Db; now: Date },
): void {
	if (feed.length === 0 || !recordsActivity(user)) {
		return
	}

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

/** What the user was shown and opened, by source. */
export interface SourceActivity {
	subImpressions: number
	subClicks: number
	recImpressions: number
	recClicks: number
}

/** Impressions and clicks per source from the last 30 days, for the adaptive ratio (`recommendationShare`). */
export async function sourceCtr(userId: string, db: Db = defaultDb): Promise<SourceActivity> {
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

	return { subImpressions, subClicks, recImpressions, recClicks }
}

/** Recommendations' share of the home feed until the user's clicks say otherwise: 3 sub : 2 rec. */
const DEFAULT_REC_SHARE = 0.4

/** Clicks needed before the share adapts. One early click used to halve or raise it by itself. */
const ADAPT_MIN_CLICKS = 10

/** Impressions at the user's overall click rate added to each source, so few of its own say little. */
const ADAPT_PRIOR_IMPRESSIONS = 100

/** The share of the feed recommendations get: more when the user opens them more often, 0.2 to 0.6. */
export function recommendationShare(activity: SourceActivity): number {
	const { subImpressions, subClicks, recImpressions, recClicks } = activity
	const clicks = subClicks + recClicks

	if (clicks < ADAPT_MIN_CLICKS) {
		return DEFAULT_REC_SHARE
	}

	const priorClicks = (ADAPT_PRIOR_IMPRESSIONS * clicks) / (subImpressions + recImpressions)
	const subRate = (subClicks + priorClicks) / (subImpressions + ADAPT_PRIOR_IMPRESSIONS)
	const recRate = (recClicks + priorClicks) / (recImpressions + ADAPT_PRIOR_IMPRESSIONS)

	return Math.max(0.2, Math.min(0.6, DEFAULT_REC_SHARE * (recRate / subRate)))
}

/**
 * Channel ids from the recommendation half that have ≥3 impressions and 0 clicks
 * in the last 30 days for this user. Videos of these "skipped channels" are shown less often.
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
