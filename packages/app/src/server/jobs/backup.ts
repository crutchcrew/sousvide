import { file, Glob } from 'bun'
import { once } from 'node:events'
import { chmod, mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

import { invariant } from '@crutchcrew/invariant'

import { config } from '../config'
import { sqlite } from '../db'
import { preparePrivateDir } from '../private-storage'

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
 * Parses a backup filename like `sousvide-2026-09-26T14-30-00.db` into a Date, or null. Only the
 * whole name `runBackup` generates counts: a copy someone named `manual-sousvide-….db` or
 * `sousvide-…-copy.db` is not a backup, so retention never deletes it.
 */
export function parseBackupDate(filename: string): Date | null {
	const m =
		/^sousvide-(?<day>\d{4}-\d{2}-\d{2})T(?<hours>\d{2})-(?<minutes>\d{2})-(?<seconds>\d{2})\.db$/u.exec(
			filename,
		)?.groups

	if (!m) {
		return null
	}

	// Convert filename-safe `T14-30-00` back to ISO `T14:30:00`.
	const d = new Date(`${m.day}T${m.hours}:${m.minutes}:${m.seconds}Z`)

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
	/** Files removed by retention pruning. */
	pruned: number
}

/**
 * Suffix for the directory a copy is staged in until it is verified. It is not `.db`, so neither
 * retention nor `backupFirstDelayMs` ever counts an unverified copy as a backup.
 */
const STAGING_SUFFIX = '.partial'

/** Deletes a staging directory with the copy in it (or a staging file of an older version), if there. */
async function discardStaging(stagingPath: string): Promise<void> {
	try {
		await rm(stagingPath, { recursive: true, force: true })
	} catch (error) {
		invariant.warn(`[backup] failed to remove unverified copy ${stagingPath}:`, error)
	}
}

/**
 * How old a staging copy must be before a later run deletes it as abandoned by a run that died.
 * Only the start of a job renews the 10-minute job lease, so a long copy can outlast it and let
 * another process start a backup while the first is still writing or checking its copy. Six hours
 * keeps that copy safe.
 */
const STALE_STAGING_MS = 6 * 60 * 60_000

/** Deletes staging copies older than `STALE_STAGING_MS`, judged by the timestamp in their name. */
async function discardAbandonedStaging(dir: string, now: number): Promise<void> {
	const names = await Array.fromAsync(
		new Glob(`sousvide-*.db${STAGING_SUFFIX}`).scan({ cwd: dir, onlyFiles: false }),
	)

	const abandoned = names.filter((name) => {
		const startedAt = parseBackupDate(name.slice(0, -STAGING_SUFFIX.length))

		return startedAt !== null && now - startedAt.getTime() > STALE_STAGING_MS
	})

	await Promise.all(abandoned.map(async (name) => discardStaging(join(dir, name))))
}

/**
 * Has `backup-worker.ts` copy the database at `source` to `copy` and verify it. Rejects with the error
 * the worker threw, or when it ends without saying that the copy is good: its exit code can be 0 even
 * when it was stopped.
 */
async function copyInWorker(source: string, copy: string): Promise<void> {
	const { workerUrl } = await import('./backup-worker')
	const worker = new Worker(workerUrl, { argv: [source, copy] })
	let verified = false

	worker.once('message', () => {
		verified = true
	})
	await once(worker, 'exit')

	invariant(verified, `[backup] the worker stopped before it verified ${copy}`)
}

/**
 * Creates a nightly backup using `VACUUM INTO`:
 * 1. Creates `SOUSVIDE_BACKUP_DIR` owner-only (0700) if it doesn't exist, and deletes staging copies
 *    abandoned by earlier runs.
 * 2. Writes the copy with `VACUUM INTO`, inside a `sousvide-<timestamp>.db.partial` directory only
 *    this user can enter (0700), and makes it owner-only (0600).
 * 3. Opens the copy and runs `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.
 * 4. Renames it to `sousvide-<timestamp>.db`.
 * 5. Prunes old backups according to the 7-daily + 4-weekly retention policy.
 *
 * Steps 2 and 3 run in a worker, which opens the file of `db` itself and so copies what is committed.
 *
 * Throws on failure so the scheduler can log and retry next time. A copy that fails or is
 * interrupted before step 4 is deleted, and the existing backups are left untouched. If the process
 * exits during a copy, its staging directory stays for a later run to delete.
 */
export async function runBackup(
	db: typeof sqlite = sqlite,
	dir: string = backupDir(),
): Promise<BackupResult> {
	const main = db.query<{ file: string }, []>('PRAGMA database_list').get()
	// The worker would open an empty database of its own, and that would pass as a backup
	invariant(main !== null && main.file !== '', '[backup] an in-memory database has no file to copy')

	preparePrivateDir(dir, '[backup]')

	const startedAt = new Date()
	await discardAbandonedStaging(dir, startedAt.getTime())

	const timestamp = startedAt
		.toISOString()
		// oxlint-disable-next-line eslint/no-inline-comments, eslint/require-unicode-regexp
		.replace(/\.\d{3}Z$/, 'Z') // Strip milliseconds
		// oxlint-disable-next-line eslint/require-unicode-regexp
		.replace(/Z$/, '')
		// oxlint-disable-next-line eslint/no-inline-comments, eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		.replace(/T(\d{2}):(\d{2}):(\d{2})$/, 'T$1-$2-$3') // Colon → dash for filenames

	const filename = `sousvide-${timestamp}.db`
	const destPath = join(dir, filename)
	const stagingDir = `${destPath}${STAGING_SUFFIX}`
	const stagingPath = join(stagingDir, filename)

	// SQLite creates the copy itself, with a mode the process's umask or a default ACL decides, and a
	// worker can't set the umask. A directory only this user can enter keeps the copy out of reach until
	// it is owner-only; the rename keeps that mode for the backup. Made before the `try`, so a run that
	// finds it taken leaves the other run's copy alone.
	await mkdir(stagingDir, { mode: 0o700 })

	try {
		// A umask that drops the owner's own bits would leave the staging directory unwritable.
		await chmod(stagingDir, 0o700)
		await copyInWorker(db.filename, stagingPath)
		await rename(stagingPath, destPath)
	} finally {
		await discardStaging(stagingDir)
	}

	// Prune old backups. Only a verified copy reaches this point, so it is safe to let it take a slot.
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

	return { path: destPath, pruned: remove.length }
}
