import { $, CryptoHasher, file, Glob } from 'bun'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import path, { join } from 'node:path'

import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'

import { backupFirstDelayMs, parseBackupDate, runBackup, selectRetention } from './backup'

/** Build a fake backup filename for a given ISO date string (YYYY-MM-DD). */
function fname(isoDay: string, time = 'T02-00-00'): string {
	return `sousvide-${isoDay}${time}.db`
}

/** The SHA-256 of the file at `filePath`, as hex. */
async function digest(filePath: string): Promise<string> {
	return new CryptoHasher('sha256').update(await file(filePath).bytes()).digest('hex')
}

const SOUSVIDE_MIGRATIONS_PATH = path.resolve(import.meta.dir, '../../db/migrations')

describe('backup job', () => {
	describe('backupFirstDelayMs', () => {
		const now = Date.parse('2026-09-26T14:30:00Z')
		const intervalMs = 24 * 60 * 60_000

		it('returns one minute when there are no backups', async () => {
			const dir = `/tmp/backup-delay-${Date.now()}-${Math.random().toString(36).slice(2)}`
			expect(await backupFirstDelayMs(intervalMs, dir, now)).toBe(60_000)
		})

		it('returns one minute when the newest backup is due or overdue', async () => {
			const dir = `/tmp/backup-delay-${Date.now()}-${Math.random().toString(36).slice(2)}`
			await $`mkdir -p ${dir}`

			try {
				await file(join(dir, 'sousvide-2026-09-25T14-29-00.db')).write('')
				expect(await backupFirstDelayMs(intervalMs, dir, now)).toBe(60_000)
			} finally {
				await $`rm -rf ${dir}`
			}
		})

		it('returns the time remaining until the newest backup is a day old', async () => {
			const dir = `/tmp/backup-delay-${Date.now()}-${Math.random().toString(36).slice(2)}`
			await $`mkdir -p ${dir}`

			try {
				await file(join(dir, 'sousvide-2026-09-26T02-00-00.db')).write('')
				expect(await backupFirstDelayMs(intervalMs, dir, now)).toBe(11.5 * 60 * 60_000)
			} finally {
				await $`rm -rf ${dir}`
			}
		})

		it('ignores a manually named copy that is newer than the real backups', async () => {
			const dir = `/tmp/backup-delay-${Date.now()}-${Math.random().toString(36).slice(2)}`
			await $`mkdir -p ${dir}`

			try {
				// The real backup is overdue; the manual copies would make it look half an hour old.
				await file(join(dir, 'sousvide-2026-09-25T14-29-00.db')).write('')
				await file(join(dir, 'manual-sousvide-2026-09-26T14-00-00.db')).write('')
				await file(join(dir, 'sousvide-2026-09-26T14-00-00-copy.db')).write('')
				expect(await backupFirstDelayMs(intervalMs, dir, now)).toBe(60_000)
			} finally {
				await $`rm -rf ${dir}`
			}
		})
	})

	// ---------------------------------------------------------------------------
	// parseBackupDate
	// ---------------------------------------------------------------------------

	describe('parseBackupDate', () => {
		it('parses a valid backup filename', () => {
			const d = parseBackupDate('sousvide-2026-09-26T14-30-00.db')
			expect(d).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(d!.getUTCFullYear()).toBe(2026)
			// oxlint-disable-next-line eslint/no-inline-comments, typescript/no-non-null-assertion
			expect(d!.getUTCMonth()).toBe(8) // 0-indexed
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(d!.getUTCDate()).toBe(26)
		})

		it('returns null for an unrecognised filename', () => {
			expect(parseBackupDate('not-a-backup.db')).toBeNull()
			expect(parseBackupDate('sousvide.db')).toBeNull()
		})

		it('accepts only the complete generated name', () => {
			expect(parseBackupDate('sousvide-2025-09-01T00-00-00.db')?.toISOString()).toBe(
				'2025-09-01T00:00:00.000Z',
			)

			for (const name of [
				'manual-sousvide-2025-09-01T00-00-00.db',
				'old.sousvide-2025-09-01T00-00-00.db',
				' sousvide-2025-09-01T00-00-00.db',
				'sousvide-2025-09-01T00-00-00-copy.db',
				'sousvide-2025-09-01T00-00-00.copy.db',
				'sousvide-2025-09-01T00-00-00.db.partial',
				'sousvide-2025-09-01T00-00-00.db.bak',
				'sousvide-2025-09-01T00-00.db',
				'sousvide-2025-13-45T00-00-00.db',
			]) {
				expect(parseBackupDate(name)).toBeNull()
			}
		})
	})

	// ---------------------------------------------------------------------------
	// selectRetention
	// ---------------------------------------------------------------------------

	describe('selectRetention', () => {
		it('keeps 7 most recent daily and 4 most recent weekly (Sunday) backups', () => {
			// Build 14 consecutive daily backups ending on a known Sunday.
			// 2026-09-20 is a Sunday (verify: new Date('2026-09-20').getUTCDay() === 0).
			const days: string[] = []

			for (let i = 0; i < 14; i += 1) {
				// oxlint-disable-next-line eslint/no-inline-comments
				const d = new Date(Date.UTC(2026, 8, 20 - i)) // 2026-09-20 down to 2026-09-07
				const iso = d.toISOString().slice(0, 10)
				days.push(fname(iso))
			}

			// Oldest first so we can reason about it; selectRetention sorts internally.
			const filenames = days.toReversed()

			const { keep, remove } = selectRetention(filenames)

			// At most 7 daily + 4 weekly = 11 files kept (with overlap if a Sunday is in top 7).
			expect(keep.length).toBeLessThanOrEqual(11)
			expect(keep.length).toBeGreaterThanOrEqual(7)

			// The 7 most recent must all be kept.
			const sorted = filenames
				// oxlint-disable-next-line typescript/no-non-null-assertion
				.map((f) => ({ f, d: parseBackupDate(f)! }))
				.toSorted((a, b) => b.d.getTime() - a.d.getTime())

			for (const { f } of sorted.slice(0, 7)) {
				expect(keep).toContain(f)
			}

			// Kept + removed = all files.
			expect(new Set([...keep, ...remove]).size).toBe(filenames.length)

			// No file appears in both lists.
			for (const f of keep) {
				expect(remove).not.toContain(f)
			}
		})

		it('keeps up to 4 weekly (Sunday) backups beyond the daily window', () => {
			// 8 Sundays, spaced 7 days apart, going back 8 weeks from a known Sunday.
			const sundays: string[] = []

			for (let week = 0; week < 8; week += 1) {
				const d = new Date(Date.UTC(2026, 8, 20 - week * 7))
				sundays.push(fname(d.toISOString().slice(0, 10)))
			}

			const { keep } = selectRetention(sundays)
			// At most 7 daily + 4 weekly; with 8 Sundays 4 of the older ones should be pruned.
			expect(keep.length).toBeLessThanOrEqual(7)
		})

		it('ignores files with unparseable names', () => {
			const files = [fname('2026-09-26'), 'backup-bad.db', 'not-a-backup.txt']
			const { keep, remove } = selectRetention(files)
			// The unrecognised names must not end up in either list.
			expect([...keep, ...remove]).not.toContain('backup-bad.db')
			expect([...keep, ...remove]).not.toContain('not-a-backup.txt')
		})
	})

	// ---------------------------------------------------------------------------
	// runBackup – creates a backup that can be opened and read
	// ---------------------------------------------------------------------------

	describe('runBackup', () => {
		let tmpDir: string
		let srcDb: Database

		beforeEach(async () => {
			tmpDir = `/tmp/backup-test-${Date.now()}-${Math.random().toString(36).slice(2)}`
			await $`mkdir -p ${tmpDir}`

			// Build a minimal DB with one row we can verify in the backup.
			const srcPath = join(tmpDir, 'src.db')
			srcDb = new Database(srcPath, { create: true })
			srcDb.run('PRAGMA journal_mode = WAL;')
			srcDb.run('PRAGMA foreign_keys = OFF;')
			migrate(drizzle({ client: srcDb }), { migrationsFolder: SOUSVIDE_MIGRATIONS_PATH })
			srcDb.run('PRAGMA foreign_keys = ON;')
			// Insert a known channel row so we can verify the backup is readable.
			srcDb
				.query(
					"INSERT OR IGNORE INTO channels (id, title, createdAt) VALUES ('UC_test_id', 'Test Channel', unixepoch() * 1000)",
				)
				.run()
		})

		afterEach(async () => {
			try {
				srcDb.close()
			} catch {
				// Already closed
			}

			await $`rm -rf ${tmpDir}`
		})

		it('creates a backup file, passes integrity_check, and backup can be opened to read a row', async () => {
			const backupPath = join(tmpDir, 'backups')
			const result = await runBackup(srcDb, backupPath)

			expect(await file(result.path).exists()).toBe(true)

			// Open the backup and read the row we inserted.
			const bk = new Database(result.path, { readonly: true })

			try {
				const row = bk
					.query<{ title: string }, []>("SELECT title FROM channels WHERE id = 'UC_test_id'")
					.get()

				expect(row?.title).toBe('Test Channel')
			} finally {
				bk.close()
			}
		})

		it('rotates automatic backups and leaves manually named copies alone', async () => {
			const backupPath = join(tmpDir, 'backups')
			await $`mkdir -p ${backupPath}`

			// Seven daily backups, Monday 2026-01-05 to Sunday 2026-01-11, an expired Tuesday one, and
			// two copies an operator saved by hand under names close to a backup's.
			const daily = [5, 6, 7, 8, 9, 10, 11].map((day) =>
				fname(`2026-01-${`${day}`.padStart(2, '0')}`),
			)

			const expired = fname('2025-12-30')

			const manual = [
				'manual-sousvide-2025-09-01T00-00-00.db',
				'sousvide-2025-09-01T00-00-00-copy.db',
			]

			for (const name of [...daily, expired, ...manual]) {
				srcDb.run(`VACUUM INTO '${join(backupPath, name)}'`)
			}

			const manualDigests = await Promise.all(
				manual.map(async (name) => digest(join(backupPath, name))),
			)

			const result = await runBackup(srcDb, backupPath)
			const left = await Array.fromAsync(new Glob('*').scan({ cwd: backupPath }))

			// The new backup pushes out the Monday; the expired one goes too.
			expect(result.pruned).toBe(2)
			expect(left.toSorted()).toEqual(
				[...daily.slice(1), path.basename(result.path), ...manual].toSorted(),
			)
			expect(await Promise.all(manual.map(async (name) => digest(join(backupPath, name))))).toEqual(
				manualDigests,
			)
		})
	})
})
