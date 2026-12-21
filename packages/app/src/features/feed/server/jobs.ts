// Side-effect module: importing it registers the feed jobs. `src/jobs.ts` imports it at startup.

import { eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { resumeWarmups } from '#/server/import-warming'
import { registerJob } from '#/server/jobs/runner'
import { toUser } from '#/server/user'

import { warmFeeds } from './feed'
import { pruneFeedEvents } from './prune'

const MINUTE = 60_000

const DAY = 24 * 60 * MINUTE

// Imports whose warm-up a previous process didn't finish. Once per process: a hot reload re-runs this
// module while the resumed warm-ups are still going.
declare global {
	var sousvideWarmupsResumed: boolean | undefined
}

globalThis.sousvideWarmupsResumed ??= false

if (!globalThis.sousvideWarmupsResumed) {
	globalThis.sousvideWarmupsResumed = true
	resumeWarmups(async (userId, onProgress, signal) => {
		const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

		if (row) {
			await warmFeeds(toUser(row), onProgress, undefined, signal)
		}
	})
}

// Daily: prune feed_events older than 30 days (per-user impression rows; daily metrics are kept).
registerJob({
	name: 'feed-events-prune',
	intervalMs: DAY,
	/*
	 * Also a minute or two after each start, not a full day later: Settings promises the rows go after
	 * 30 days, and an instance restarted more often than daily would otherwise never prune.
	 */
	firstDelayMs: () => MINUTE + Math.random() * MINUTE,
	run: async () => {
		pruneFeedEvents()
	},
})
