/*
 * The slow part of a backup: `VACUUM INTO` and the checks of the copy. SQLite runs each of them in one
 * synchronous call, about a second in all for a 90 MB database, so `runBackup` runs this module as a
 * worker to keep the server answering meanwhile. It posts a message once the copy is verified, or throws.
 */
import { Database } from 'bun:sqlite'
import { chmodSync } from 'node:fs'
import { argv } from 'node:process'
import { parentPort } from 'node:worker_threads'

import { assertForeignKeys } from '../db/foreign-keys'

/**
 * This module's own file. Vite's server build doesn't bundle `new Worker(new URL('./file.ts', …))`, but
 * it does give a module imported with `import()` a file of its own, which this names in the build and
 * in the sources alike.
 */
export const workerUrl = new URL(import.meta.url)

/** Copies the committed state of the live database over a connection of its own. */
function copyDatabase(source: string, copy: string): void {
	const live = new Database(source, { readwrite: true })

	try {
		live.run('PRAGMA busy_timeout = 5000')
		live.run(`VACUUM INTO '${copy.replaceAll("'", "''")}'`)
	} finally {
		live.close()
	}
}

/**
 * Throws unless the database at `path` passes `PRAGMA integrity_check` and the foreign key check
 * startup runs, so a copy is kept only if the app would start on it.
 *
 * `VACUUM INTO` copies rows as they are, so a foreign key violation in the copy is one in the live
 * database too. Every backup then fails until someone repairs the data, and the older copies stay
 * as the last ones that restore.
 *
 * The copy is opened read-write, though nothing writes to it. SQLite leaves CHECK constraints out of
 * the schema it loads on a read-only connection, so `integrity_check` there passes a row that
 * breaks one (`sqlite3AddCheckConstraint` in `src/build.c`). The staging file is private to this
 * run, and it is deleted if the check fails.
 */
function verify(path: string): void {
	const backup = new Database(path, { readwrite: true })

	try {
		const rows = backup.query<{ integrity_check: string }, []>('PRAGMA integrity_check').all()

		if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
			throw new Error(`[backup] integrity_check failed for ${path}: ${JSON.stringify(rows)}`)
		}

		assertForeignKeys(
			backup,
			`[backup] foreign_key_check failed for ${path}. The live database had these rows when copied; the app refuses to start on such a database, and backups will fail until they are repaired. Older backups are kept. First 10`,
		)
	} finally {
		backup.close()
	}
}

// Null on the main thread, which imports this module for `workerUrl`
if (parentPort !== null) {
	const [source, copy] = argv.slice(2)

	copyDatabase(source, copy)
	chmodSync(copy, 0o600)
	verify(copy)
	// oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker's port has no origin.
	parentPort.postMessage('verified')
}
