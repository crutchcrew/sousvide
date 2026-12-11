import { $, file, Glob } from 'bun'
import { Database } from 'bun:sqlite'
import { join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'

import { config } from '../config'
import { sqlite } from '../db'

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

/** Directory where backups are written. Default: a `backups/` sibling of SOUSVIDE_DATABASE_PATH. */
export function backupDir(): string {
	return config.backupDir
}

const MINUTE = 60_000

async function backupFilenames(dir: string): Promise<string[]> {
	try {
		return await Array.fromAsync(new Glob('*.db').scan({ cwd: dir }))
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
			return []
		}

		throw error
	}
}

/** Returns the time until a daily backup is due, with a one-minute startup floor. */
export async function backupFirstDelayMs(
	intervalMs: number,
	dir: string = backupDir(),
	now: number = Date.now(),
): Promise<number> {
	const filenames = await backupFilenames(dir)

	const newest = filenames
		.map((filename) => parseBackupDate(filename))
		.filter((date): date is Date => date !== null)
		.toSorted((a, b) => b.getTime() - a.getTime())
		.at(0)

	if (!newest) {
		return MINUTE
	}

	return Math.min(intervalMs, Math.max(MINUTE, newest.getTime() + intervalMs - now))
}

// ---------------------------------------------------------------------------
// Retention helpers
// ---------------------------------------------------------------------------

/**
 * Parses a backup filename like `sousvide-2026-09-26T14-30-00.db` into a Date, or null.
 */
export function parseBackupDate(filename: string): Date | null {
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const m = /sousvide-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})\.db$/.exec(filename)

	if (!m) {
		return null
	}

	// Convert filename-safe `T14-30-00` back to ISO `T14:30:00`.
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const iso = `${m[1].replace(/T(\d{2})-(\d{2})-(\d{2})$/, 'T$1:$2:$3')}Z`
	const d = new Date(iso)

	// oxlint-disable-next-line unicorn/prefer-number-properties
	return isNaN(d.getTime()) ? null : d
}

/** Backup files split into those to keep and those to delete. */
export interface RetentionPlan {
	keep: string[]
	remove: string[]
}

/**
 * Selects which backup files to keep: the 7 most recent daily backups plus the 4 most recent
 * weekly backups (taken on the most recent Sunday). Files not in the keep set are returned as the
 * delete list.
 */
export function selectRetention(filenames: string[]): RetentionPlan {
	// Pair each filename with its parsed date; drop unparseable names.
	// Only consider files whose names we can parse; silently ignore everything else.
	// oxlint-disable-next-line anti-slop/no-array-filter-map
	const dated = filenames
		.map((f) => ({ f, d: parseBackupDate(f) }))
		.filter((x): x is { f: string; d: Date } => x.d !== null)
		// oxlint-disable-next-line eslint/no-inline-comments
		.toSorted((a, b) => b.d.getTime() - a.d.getTime()) // Newest first

	const parseable = new Set(dated.map(({ f }) => f))
	const keepSet = new Set<string>()

	// Keep the 7 most recent daily backups.
	for (const { f } of dated.slice(0, 7)) {
		keepSet.add(f)
	}

	// Keep the 4 most recent weekly backups (Sunday = day 0).
	const weeklySeen: number[] = []

	for (const { f, d } of dated) {
		if (d.getUTCDay() !== 0) {
			continue
			// oxlint-disable-next-line eslint/no-inline-comments
		} // Not a Sunday

		if (weeklySeen.length >= 4) {
			break
		}

		weeklySeen.push(d.getTime())
		keepSet.add(f)
	}

	const keep = [...keepSet]
	// Only parseable files are eligible to be pruned; unknown/foreign files are left untouched.
	const remove = [...parseable].filter((f) => !keepSet.has(f))

	return { keep, remove }
}

// ---------------------------------------------------------------------------
// Backup execution
// ---------------------------------------------------------------------------

export interface BackupResult {
	/** Absolute path to the new backup file. */
	path: string
	/** True if `PRAGMA integrity_check` returned only "ok". */
	integrityOk: boolean
	/** Files removed by retention pruning. */
	pruned: number
}

/**
 * Creates a nightly backup using `VACUUM INTO`:
 * 1. Creates `SOUSVIDE_BACKUP_DIR` if it doesn't exist.
 * 2. Writes `sousvide-<timestamp>.db` using `VACUUM INTO`.
 * 3. Opens the backup and runs `PRAGMA integrity_check`.
 * 4. Prunes old backups according to the 7-daily + 4-weekly retention policy.
 *
 * Throws on failure so the scheduler can log and retry next time.
 */
export async function runBackup(
	db: typeof sqlite = sqlite,
	dir: string = backupDir(),
): Promise<BackupResult> {
	await $`mkdir -p ${dir}`

	const timestamp = new Date()
		.toISOString()
		// oxlint-disable-next-line eslint/no-inline-comments, eslint/require-unicode-regexp
		.replace(/\.\d{3}Z$/, 'Z') // Strip milliseconds
		// oxlint-disable-next-line eslint/require-unicode-regexp
		.replace(/Z$/, '')
		// oxlint-disable-next-line eslint/no-inline-comments, eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		.replace(/T(\d{2}):(\d{2}):(\d{2})$/, 'T$1-$2-$3') // Colon → dash for filenames

	const filename = `sousvide-${timestamp}.db`
	const destPath = join(dir, filename)

	// VACUUM INTO creates a fresh, compacted copy of the DB at the target path.
	db.run(`VACUUM INTO '${destPath.replaceAll("'", "''")}'`)

	// Open the backup and verify integrity.
	const backup = new Database(destPath, { readonly: true })
	let integrityOk = false

	try {
		const rows = backup.query<{ integrity_check: string }, []>('PRAGMA integrity_check').all()
		integrityOk = rows.length === 1 && rows[0].integrity_check === 'ok'

		if (!integrityOk) {
			invariant.error(`[backup] integrity_check failed for ${destPath}:`, rows)
		}
	} finally {
		backup.close()
	}

	// Prune old backups.
	const allFiles = await Array.fromAsync(new Glob('*.db').scan({ cwd: dir }))
	const { remove } = selectRetention(allFiles)

	for (const f of remove) {
		try {
			// oxlint-disable-next-line eslint/no-await-in-loop
			await file(join(dir, f)).delete()
		} catch (error) {
			invariant.warn(`[backup] failed to remove ${f}:`, error)
		}
	}

	return { path: destPath, integrityOk, pruned: remove.length }
}
