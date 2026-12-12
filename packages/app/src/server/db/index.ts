import { file } from 'bun'
import { Database } from 'bun:sqlite'

import { invariant } from '@crutchcrew/invariant'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'

import { config } from '../config'
import { engineOwns } from '../engine'
import { collect, gauge } from '../metrics'

/*
 * Behind sousvide-engine with its `migrations` feature (engine/README.md), the engine owns this file:
 * it migrates it before this process starts, reports its size in /metrics, and checkpoints the WAL
 * after this process has exited. This process still opens it with the same PRAGMAs and writes to it;
 * both sides wait for each other's write lock under `busy_timeout`.
 */
const engineOwnsDatabase = engineOwns('migrations')

const databaseBytes = gauge('sqlite_bytes', 'SQLite database file size in bytes')

const walBytes = gauge('sqlite_wal_bytes', 'SQLite WAL file size in bytes')

// The engine reports these itself when it owns the file, so the merged /metrics has each once
if (!engineOwnsDatabase) {
	collect('sqlite', () => {
		databaseBytes.set(file(config.databasePath).size)
		walBytes.set(file(`${config.databasePath}-wal`).size)
	})
}

export const sqlite = new Database(config.databasePath, { create: true })

// Wait up to 5 s for a write lock before failing with SQLITE_BUSY.
sqlite.run('PRAGMA busy_timeout = 5000;')

// WAL mode: readers never block writers and a single writer doesn't block readers.
sqlite.run('PRAGMA journal_mode = WAL;')

// NORMAL is safe with WAL: a power loss can only roll back the last transaction, not corrupt the DB.
sqlite.run('PRAGMA synchronous = NORMAL;')

export const db = drizzle({ client: sqlite })

// Migrations run in one transaction, where `PRAGMA foreign_keys` can't be changed, and rebuilding a
// table (create, copy, drop, rename) needs them off. So migrate first, check, then turn them on. The
// engine does the same before starting this process when it owns the database.
if (!engineOwnsDatabase) {
	migrate(db, { migrationsFolder: config.migrationsPath })

	const violations = sqlite.query('PRAGMA foreign_key_check').all()

	invariant(
		violations.length === 0,
		() => `Foreign key violations after migrating: ${JSON.stringify(violations.slice(0, 10))}`,
	)
}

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
	// The engine closes the file last, after this process has exited, and checkpoints it then
	if (engineOwnsDatabase) {
		invariant.log('[db] closing SQLite (the engine checkpoints the WAL)')
		sqlite.close()

		return
	}

	invariant.log('[db] checkpointing WAL and closing SQLite')

	try {
		sqlite.run('PRAGMA wal_checkpoint(TRUNCATE);')
	} catch (error) {
		invariant.error('[db] checkpoint failed:', error)
	}

	sqlite.close()
}
