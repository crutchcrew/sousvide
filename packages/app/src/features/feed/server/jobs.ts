// Side-effect module: importing it registers the feed jobs. `src/jobs.ts` imports it at startup.

import { invariant } from '@crutchcrew/invariant'
import { eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { engineOwns } from '#/server/engine'
import { resumeWarmups } from '#/server/import-warming'
import { registerJob } from '#/server/jobs/runner'
import { toUser } from '#/server/user'

import { warmFeeds } from './feed'
import { pruneFeedEvents } from './prune-events'

const DAY = 24 * 60 * 60_000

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

// Daily: prune feed_events older than 30 days (per-user impression rows; daily metrics are kept). The
// engine runs it instead when it owns `jobs:feed-events-prune`.
if (!engineOwns('jobs:feed-events-prune')) {
	registerJob({
		name: 'feed-events-prune',
		intervalMs: DAY,
		run: async () => {
			try {
				pruneFeedEvents()
			} catch (error) {
				invariant.error('[jobs] feed-events-prune failed:', error)
			}
		},
	})
}
