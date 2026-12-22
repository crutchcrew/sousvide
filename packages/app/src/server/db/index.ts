import { file } from 'bun'
import { Database } from 'bun:sqlite'
import { dirname } from 'node:path'

import { invariant } from '@crutchcrew/invariant'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'

import { config } from '../config'
import { collect, gauge } from '../metrics'
import { createPrivateDir, createPrivateFileIfMissing } from '../private-storage'
import { assertForeignKeys } from './foreign-keys'

const databaseBytes = gauge('sqlite_bytes', 'SQLite database file size in bytes')

const walBytes = gauge('sqlite_wal_bytes', 'SQLite WAL file size in bytes')

collect('sqlite', () => {
	databaseBytes.set(file(config.databasePath).size)
	walBytes.set(file(`${config.databasePath}-wal`).size)
})

/**
 * Opens the database at `path`. A new database gets its directory (0700) and file (0600) created
 * owner-only first, so its WAL and SHM files, which take the database file's mode, are owner-only too.
 * A directory or database that already exists keeps its mode.
 */
function openDatabase(path: string): Database {
	if (path !== ':memory:' && !path.startsWith('file:')) {
		createPrivateDir(dirname(path))
		createPrivateFileIfMissing(path)
	}

	return new Database(path, { create: true })
}

export const sqlite = openDatabase(config.databasePath)

// Wait up to 5 s for a write lock before failing with SQLITE_BUSY.
sqlite.run('PRAGMA busy_timeout = 5000;')

// WAL mode: readers never block writers and a single writer doesn't block readers.
sqlite.run('PRAGMA journal_mode = WAL;')

// NORMAL is safe with WAL: a power loss can only roll back the last transaction, not corrupt the DB.
sqlite.run('PRAGMA synchronous = NORMAL;')

export const db = drizzle({ client: sqlite })

// Migrations run in one transaction, where `PRAGMA foreign_keys` can't be changed, and rebuilding a
// table (create, copy, drop, rename) needs them off. So migrate first, check, then turn them on.
migrate(db, { migrationsFolder: config.migrationsPath })

assertForeignKeys(sqlite, 'Foreign key violations after migrating')

sqlite.run('PRAGMA foreign_keys = ON;')

// ---------------------------------------------------------------------------
// Healthcheck helper (used by /healthz in the m9-release lane)
// ---------------------------------------------------------------------------

/**
 * Returns true when SQLite is reachable: runs a trivial query and returns false on any error.
 * Cheap enough for a liveness check on every request.
 */
export function dbHealthy(): boolean {
	try {
		sqlite.query('SELECT 1').get()

		return true
	} catch {
		return false
	}
}

// ---------------------------------------------------------------------------
// Checkpoint WAL and close cleanly after lifecycle.ts has drained requests and jobs.
// ---------------------------------------------------------------------------

export function closeDb(): void {
	invariant.log('[db] checkpointing WAL and closing SQLite')

	try {
		sqlite.run('PRAGMA wal_checkpoint(TRUNCATE);')
	} catch (error) {
		invariant.error('[db] checkpoint failed:', error)
	}

	sqlite.close()
}
