import { invariant } from '@crutchcrew/invariant'
import { lt } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import { feedEventsTable } from '#/server/db/schema/feed'
import type { LibraryDb as Db } from '#/server/db/types'

const DAY = 24 * 60 * 60_000

/** How long per-user feed impressions are kept; the daily metrics are kept for good. */
const RETENTION_MS = 30 * DAY

export interface PruneFeedEventsOpts {
	db?: Db
	now?: Date
}

/**
 * `feed-events-prune`: deletes the `feed_events` impressions shown more than 30 days ago (a row
 * exactly at the cutoff stays). Returns the rows deleted. Behind sousvide-engine the engine runs it
 * (`engine/src/jobs/feed_events_prune.rs`).
 */
export function pruneFeedEvents(opts: PruneFeedEventsOpts = {}): number {
	const database = opts.db ?? defaultDb
	const cutoff = new Date((opts.now ?? new Date()).getTime() - RETENTION_MS)

	const { changes } = database
		.delete(feedEventsTable)
		.where(lt(feedEventsTable.shownAt, cutoff))
		.run()

	if (changes > 0) {
		invariant.log(`[jobs] feed-events-prune: removed ${changes} old feed events`)
	}

	return changes
}
