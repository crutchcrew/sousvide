import { $, CryptoHasher, file, Glob } from 'bun'
import { type Changes, Database, type SQLQueryBindings } from 'bun:sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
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

/** Leaves the copy as written. */
function intact(): void {
	// A good copy: nothing to damage.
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
		return error instanceof Error
			? error
			: new Error('Rejected with a non-Error value', { cause: error })
	}
}

// Seven daily backups, Monday to Sunday, so one more makes the Monday the first to go.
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

/** The SHA-256 of the file at `path`, as hex. */
async function digest(path: string): Promise<string> {
	return new CryptoHasher('sha256').update(await file(path).bytes()).digest('hex')
}

/** Every file in `dir`, hidden ones included, mapped to its digest. */
async function snapshot(dir: string): Promise<Record<string, string>> {
	const names = await Array.fromAsync(new Glob('*').scan({ cwd: dir, dot: true }))

	const entries = await Promise.all(
		names.map(async (name) => [name, await digest(join(dir, name))] as const),
	)

	return Object.fromEntries(entries)
}

/** Writes seven real backup databases from `source`, Monday 2026-01-05 to Sunday 2026-01-11. */
async function seedBackups(source: Database, dir: string): Promise<void> {
	await $`mkdir -p ${dir}`

	for (const day of DAYS) {
		source.run(`VACUUM INTO '${join(dir, `sousvide-${day}T02-00-00.db`)}'`)
	}
}

describe('runBackup with a staged copy', () => {
	let root: string
	let srcPath: string
	let dir: string
	let originals: Record<string, string>

	beforeAll(async () => {
		root = `/tmp/backup-verify-${Date.now()}-${Math.random().toString(36).slice(2)}`
		await $`mkdir -p ${root}`
		srcPath = join(root, 'src.db')

		const src = new Database(srcPath, { create: true })

		try {
			src.run('PRAGMA journal_mode = WAL')
			src.run('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
			src.run("INSERT INTO notes (body) VALUES ('kept')")
		} finally {
			src.close()
		}
	})

	afterAll(async () => {
		await $`rm -rf ${root}`
	})

	beforeEach(async () => {
		dir = join(root, crypto.randomUUID())

		const src = new Database(srcPath)

		try {
			await seedBackups(src, dir)
		} finally {
			src.close()
		}

		originals = await snapshot(dir)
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

		expect(`${error}`).toContain('integrity_check failed')
		expect(await snapshot(dir)).toEqual(originals)
	})

	it('leaves every existing backup alone when integrity_check throws', async () => {
		const error = await failure(backUp(garble))

		expect(`${error}`).toContain('not a database')
		expect(await snapshot(dir)).toEqual(originals)
	})

	it('leaves every existing backup alone when the copy fails partway', async () => {
		const error = await failure(backUp(interrupt))

		expect(`${error}`).toBe('Error: disk I/O error')
		expect(await snapshot(dir)).toEqual(originals)
	})

	it('rotates normally on the next good run', async () => {
		expect(await failure(backUp(corruptIndex))).not.toBeNull()

		const result = await backUp(intact)
		const kept = Object.entries(originals).filter(([name]) => name !== OLDEST)

		expect(result.pruned).toBe(1)
		expect(await snapshot(dir)).toEqual({
			...Object.fromEntries(kept),
			[basename(result.path)]: await digest(result.path),
		})
	})

	it('deletes staging copies abandoned by earlier runs, and only those', async () => {
		// Same format as runBackup's timestamp: a copy another process started a minute ago.
		const recent = `sousvide-${new Date(Date.now() - 60_000).toISOString().slice(0, 19).replaceAll(':', '-')}.db.partial`
		const abandoned = 'sousvide-2026-01-04T02-00-00.db.partial'

		await Promise.all(
			[recent, abandoned, 'manual-sousvide-2026-01-04T02-00-00.db.partial', 'notes.db.partial'].map(
				async (name) => file(join(dir, name)).write(name),
			),
		)

		const before = await snapshot(dir)
		const result = await backUp(intact)
		const kept = Object.entries(before).filter(([name]) => name !== OLDEST && name !== abandoned)

		expect(await snapshot(dir)).toEqual({
			...Object.fromEntries(kept),
			[basename(result.path)]: await digest(result.path),
		})
	})
})
