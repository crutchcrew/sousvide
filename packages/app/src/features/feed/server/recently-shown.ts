import { and, eq, gte, isNull, sql } from 'drizzle-orm'

import { feedEventsTable } from '#/server/db/schema/feed'
import type { LibraryDb as Db } from '#/server/db/types'
import type { User } from '#/server/user'

/** How long a video the user was shown and didn't open waits behind the ones they weren't shown. */
const RESTING_TIME = 72 * 60 * 60_000

/**
 * The videos the home feed showed the user lately and they didn't open, with the time each was last
 * shown. Read on every request and never cached: a reload has to know what the load before it
 * showed. Empty with watch history off, also for what was recorded before.
 */
export function recentlyShown(user: User, db: Db, now = Date.now()): Map<string, number> {
	if (!user.preferences.watchHistory) {
		return new Map()
	}

	const since = new Date(now - RESTING_TIME)

	const rows = db
		.select({
			videoId: feedEventsTable.videoId,
			lastShownAt: sql<number>`max(${feedEventsTable.shownAt})`.mapWith(Number),
		})
		.from(feedEventsTable)
		.where(
			and(
				eq(feedEventsTable.userId, user.id),
				gte(feedEventsTable.shownAt, since),
				isNull(feedEventsTable.clickedAt),
			),
		)
		.groupBy(feedEventsTable.videoId)
		.all()

	return new Map(rows.map(({ videoId, lastShownAt }) => [videoId, lastShownAt]))
}
