import { Database } from 'bun:sqlite'

/* Helpers the API area bench cases share. */

/** A video id `videoIdParam` accepts (its last character is one of sixteen), from a number. */
export function benchVideoId(index: number): string {
	return `perf${String(index).padStart(6, '0')}0`
}

/**
 * Runs `work` on the run's database while the server keeps it open, as `seedMarks` does, then
 * checkpoints, so the measured run doesn't pay for the WAL a reset between runs left behind.
 */
export function withDatabase(databasePath: string, work: (database: Database) => void): void {
	const database = new Database(databasePath)

	try {
		database.run('PRAGMA busy_timeout = 5000')
		database.transaction(() => {
			work(database)
		})()
		database.run('PRAGMA wal_checkpoint(TRUNCATE)')
	} finally {
		database.close()
	}
}
