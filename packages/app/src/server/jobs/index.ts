// Side-effect module: importing it registers the shared background jobs and starts the runner.
// Loaded lazily by `middleware.ts` on the first request (dev and the node build only) — `astro
// check`/`bun test` never import this file. The feature jobs (refresh-channels, backfill-videos,
// feed-events-prune) register themselves from `src/jobs.ts`, which the middleware imports first.

import { runCanary } from '../canary'
import { backupFirstDelayMs } from './backup'
import { maintainDatabase, sweepExpiredSessions } from './maintenance'
import { registerJob, startJobs } from './runner'

const HOUR = 60 * 60_000

const DAY = 24 * HOUR

// Daily: run PRAGMA optimize (helps the query planner), checkpoint the WAL, and prune / back up.
registerJob({
	name: 'db-maintenance',
	intervalMs: DAY,
	firstDelayMs: async () => {
		const delay = await backupFirstDelayMs(DAY)

		return delay
	},
	run: async () => {
		await maintainDatabase()
	},
})

// Daily: sweep expired and revoked sessions so the sessions table doesn't grow forever.
registerJob({
	name: 'session-sweep',
	intervalMs: DAY,
	run: async () => {
		sweepExpiredSessions()
	},
})

registerJob({
	name: 'canary',
	intervalMs: HOUR,
	jitterMs: 0,
	run: async () => {
		await runCanary()
	},
})

startJobs()
