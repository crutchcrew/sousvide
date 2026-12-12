import { invariant } from '@crutchcrew/invariant'

import { sweepApiTokens } from '../auth/invidious/api-tokens'
import { sweepSessions } from '../auth/tokens'
import { db, sqlite } from '../db'
import { backupDir, runBackup } from './backup'

/**
 * One db-maintenance run: `PRAGMA optimize` and a WAL checkpoint, then a backup. The two steps are
 * independent, so a failed one never skips the other. Afterwards the run throws, naming each failed
 * step, so the runner counts the run as failed and logs it once.
 */
export async function maintainDatabase(
	database: typeof sqlite = sqlite,
	dir: string = backupDir(),
): Promise<void> {
	const failures = [
		await attempt('pragma', () => {
			database.run('PRAGMA optimize;')
			database.run('PRAGMA wal_checkpoint(TRUNCATE);')
		}),
		await attempt('backup', async () => {
			const result = await runBackup(database, dir)
			invariant.log(`[jobs] backup: path=${result.path} pruned=${result.pruned}`)
		}),
	].filter((failure) => failure !== null)

	if (failures.length > 0) {
		throw new AggregateError(failures, failures.map((failure) => failure.message).join('; '))
	}
}

/** Runs one step and returns its failure, named after the step, instead of throwing it. */
async function attempt(step: string, work: () => Promise<void> | void): Promise<Error | null> {
	try {
		await work()

		return null
	} catch (error) {
		const reason = error instanceof Error ? error.message : 'threw a non-Error value'

		return new Error(`${step} failed: ${reason}`, { cause: error })
	}
}

/** One session-sweep run: deletes expired and revoked sessions and API tokens. Throws on failure. */
export function sweepExpiredSessions(database: typeof db = db): void {
	const removed = sweepSessions(database) + sweepApiTokens(database)

	if (removed > 0) {
		invariant.log(`[jobs] session-sweep: removed ${removed} expired or revoked sessions`)
	}
}
