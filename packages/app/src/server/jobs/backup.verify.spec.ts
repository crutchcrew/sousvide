import { $, file, Glob } from 'bun'
import { type Changes, Database, type SQLQueryBindings } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { runBackup } from './backup'

/** A distinctive four-byte integer key, so its bytes are easy to find in the index page. */
const KEY = 0x01_23_45_67

/**
 * A source database that hands each copy `VACUUM INTO` writes to `damage`, which stands in for a
 * disk or an interrupted write spoiling it.
 */
class DamagedCopies extends Database {
	readonly #damage: (copy: string) => void

	public constructor(path: string, damage: (copy: string) => void) {
		super(path)
		this.#damage = damage
	}

	public override run(sql: string, ...bindings: SQLQueryBindings[][]): Changes {
		const changes = super.run(sql, ...bindings)
		const copy = /^VACUUM INTO '(?<copy>.+)'$/u.exec(sql)?.groups?.copy

		if (copy !== undefined) {
			this.#damage(copy)
		}

		return changes
	}
}

/** Changes one key in an index page, so the index no longer matches its table. */
function corruptIndex(copy: string): void {
	const db = new Database(copy)
	let start: number
	let pageSize: number

	try {
		db.run('PRAGMA journal_mode = DELETE')
		db.run('CREATE TABLE damage (n INTEGER)')
		db.run('CREATE INDEX damage_n ON damage (n)')
		db.run(`INSERT INTO damage VALUES (${KEY})`)

		const root = db
			.query<{ rootpage: number }, [string]>('SELECT rootpage FROM sqlite_schema WHERE name = ?')
			.get('damage_n')

		const size = db.query<{ page_size: number }, []>('PRAGMA page_size').get()

		if (!root || !size) {
			throw new Error('damage_n index or page size not found')
		}

		pageSize = size.page_size
		start = (root.rootpage - 1) * pageSize
	} finally {
		db.close()
	}

	const bytes = readFileSync(copy)
	const key = new Uint8Array(4)
	new DataView(key.buffer).setInt32(0, KEY)
	const at = bytes.indexOf(key, start)

	if (at < start || at >= start + pageSize) {
		throw new Error('index key not found in its root page')
	}

	bytes.writeInt32BE(KEY + 1, at)
	writeFileSync(copy, bytes)
}

/** Overwrites the copy with bytes SQLite cannot open, so `integrity_check` itself throws. */
function garble(copy: string): void {
	truncateSync(copy, 0)
	truncateSync(copy, 8192)
}

/** Cuts the copy short and fails, as an interrupted `VACUUM INTO` would. */
function interrupt(copy: string): void {
	truncateSync(copy, 1024)
	throw new Error('disk I/O error')
}

/** The error `promise` rejects with; Bun types the `rejects` matcher as void, which lint won't await. */
async function failure(promise: Promise<unknown>): Promise<Error | null> {
	try {
		await promise

		return null
	} catch (error) {
		return error instanceof Error ? error : new Error(String(error))
	}
}

/** Every entry in `dir`, hidden files included, sorted. */
async function listDir(dir: string): Promise<string[]> {
	const names = await Array.fromAsync(new Glob('*').scan({ cwd: dir, dot: true }))

	return names.toSorted()
}

// Monday 2026-01-05 to Sunday 2026-01-11: seven daily backups, so one more makes the Monday go.
const DAYS = [
	'2026-01-05',
	'2026-01-06',
	'2026-01-07',
	'2026-01-08',
	'2026-01-09',
	'2026-01-10',
	'2026-01-11',
]

const OLDEST = 'sousvide-2026-01-05T02-00-00.db'

/** Writes seven real backup databases from `source` and returns each one's bytes by filename. */
async function seedBackups(
	source: Database,
	dir: string,
): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
	await $`mkdir -p ${dir}`
	const originals = new Map<string, Uint8Array<ArrayBuffer>>()

	for (const day of DAYS) {
		const name = `sousvide-${day}T02-00-00.db`
		source.run(`VACUUM INTO '${join(dir, name)}'`)
		// oxlint-disable-next-line eslint/no-await-in-loop -- seeding runs one file at a time
		originals.set(name, await file(join(dir, name)).bytes())
	}

	return originals
}

/** Asserts `dir` holds exactly `expected`, and every original in it is byte-for-byte unchanged. */
async function expectBackups(
	dir: string,
	originals: Map<string, Uint8Array<ArrayBuffer>>,
	expected: string[],
): Promise<void> {
	expect(await listDir(dir)).toEqual(expected.toSorted())

	for (const name of expected) {
		const bytes = originals.get(name)

		if (bytes) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- comparing one file at a time
			expect(await file(join(dir, name)).bytes()).toEqual(bytes)
		}
	}
}

describe('runBackup when the new copy cannot be verified', () => {
	let tmpDir: string
	let srcPath: string
	let dir: string
	let originals: Map<string, Uint8Array<ArrayBuffer>>

	beforeEach(async () => {
		tmpDir = `/tmp/backup-verify-${Date.now()}-${Math.random().toString(36).slice(2)}`
		await $`mkdir -p ${tmpDir}`
		srcPath = join(tmpDir, 'src.db')
		dir = join(tmpDir, 'backups')

		const src = new Database(srcPath, { create: true })

		try {
			src.run('PRAGMA journal_mode = WAL')
			src.run('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
			src.run("INSERT INTO notes (body) VALUES ('kept')")
			originals = await seedBackups(src, dir)
		} finally {
			src.close()
		}
	})

	afterEach(async () => {
		await $`rm -rf ${tmpDir}`
	})

	/** Runs one backup of the source, with each copy passed to `damage` first. */
	async function backUp(damage: (copy: string) => void): ReturnType<typeof runBackup> {
		const src = new DamagedCopies(srcPath, damage)

		try {
			return await runBackup(src, dir)
		} finally {
			src.close()
		}
	}

	it('rejects a copy that fails integrity_check and leaves every existing backup alone', async () => {
		const error = await failure(backUp(corruptIndex))

		expect(String(error)).toContain('integrity_check failed')
		await expectBackups(dir, originals, [...originals.keys()])
	})

	it('leaves every existing backup alone when integrity_check throws', async () => {
		const error = await failure(backUp(garble))

		expect(String(error)).toContain('not a database')
		await expectBackups(dir, originals, [...originals.keys()])
	})

	it('leaves every existing backup alone when the copy fails partway', async () => {
		const error = await failure(backUp(interrupt))

		expect(String(error)).toBe('Error: disk I/O error')
		await expectBackups(dir, originals, [...originals.keys()])
	})

	it('rotates normally on the next good run', async () => {
		expect(await failure(backUp(corruptIndex))).not.toBeNull()

		const result = await backUp(() => {
			// A good copy: nothing to damage.
		})

		expect(result.pruned).toBe(1)
		await expectBackups(dir, originals, [
			...[...originals.keys()].filter((name) => name !== OLDEST),
			basename(result.path),
		])
	})
})
