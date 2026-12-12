import { invariant } from '@crutchcrew/invariant'
import { lt } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import { feedEventsTable } from '#/server/db/schema/feed'

const DAY = 24 * 60 * 60_000

/**
 * One feed-events-prune run: deletes feed_events older than 30 days (per-user impression rows; the
 * daily metrics are kept). Throws on failure, so the runner counts the run as failed.
 */
export function pruneFeedEvents(database: typeof defaultDb = defaultDb, now = Date.now()): void {
	const cutoff = new Date(now - 30 * DAY)
	const result = database.delete(feedEventsTable).where(lt(feedEventsTable.shownAt, cutoff)).run()

	if (result.changes > 0) {
		invariant.log(`[jobs] feed-events-prune: removed ${result.changes} old feed events`)
	}
}
