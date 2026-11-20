// Side-effect module: importing it registers the shared background jobs and starts the runner.
// Loaded lazily by `middleware.ts` on the first request (dev and the node build only) — `astro
// check`/`bun test` never import this file. The feature jobs (refresh-channels, backfill-videos,
// feed-events-prune) register themselves from `src/jobs.ts`, which the middleware imports first.

import { invariant } from '@crutchcrew/invariant'

import { sweepApiTokens } from '../auth/invidious/api-tokens'
import { sweepSessions } from '../auth/tokens'
import { runCanary } from '../canary'
import { db, sqlite } from '../db'
import { backupFirstDelayMs, runBackup } from './backup'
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
		try {
			sqlite.run('PRAGMA optimize;')
			sqlite.run('PRAGMA wal_checkpoint(TRUNCATE);')
		} catch (error) {
			invariant.error('[jobs] db-maintenance: pragma failed:', error)
		}

		try {
			const result = await runBackup()
			invariant.log(
				`[jobs] backup: path=${result.path} integrity=${result.integrityOk} pruned=${result.pruned}`,
			)

			if (!result.integrityOk) {
				invariant.error('[jobs] backup: integrity_check failed — see above')
			}
		} catch (error) {
			invariant.error('[jobs] backup failed:', error)
		}
	},
})

// Daily: sweep expired and revoked sessions so the sessions table doesn't grow forever.
registerJob({
	name: 'session-sweep',
	intervalMs: DAY,
	run: async () => {
		try {
			const removed = sweepSessions(db) + sweepApiTokens(db)

			if (removed > 0) {
				invariant.log(`[jobs] session-sweep: removed ${removed} expired or revoked sessions`)
			}
		} catch (error) {
			invariant.error('[jobs] session-sweep failed:', error)
		}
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
