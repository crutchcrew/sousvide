import { Glob, sleepSync, spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'

/*
 * Behind sousvide-engine another process writes this database too (its jobs, later its APIs). A
 * transaction that reads, then writes after that process committed, fails at once with
 * SQLITE_BUSY_SNAPSHOT when it began with a plain (deferred) `BEGIN`: its snapshot is stale and
 * waiting can't refresh it, so `busy_timeout` doesn't help. `BEGIN IMMEDIATE` takes the write lock
 * first, so the other writer waits for the commit instead. Every transaction in the app writes, so
 * every one starts immediate.
 */

const dir = join(tmpdir(), `sousvide-transactions-${crypto.randomUUID()}`)

/** A second process writing one row as the engine does: its own connection, waiting up to 5 s for the lock. */
const WRITER = `
import { write } from 'bun'
import { Database } from 'bun:sqlite'
import { argv } from 'node:process'

const database = new Database(argv[1])
database.run('PRAGMA busy_timeout = 5000')
await write(argv[2], 'writing')
database.run('INSERT INTO counter (n) VALUES (100)')
database.close()
`

/** Opens `path` with the PRAGMAs of `db/index.ts`. */
function openDatabase(path: string): Database {
	const sqlite = new Database(path, { create: true })
	sqlite.run('PRAGMA busy_timeout = 5000;')
	sqlite.run('PRAGMA journal_mode = WAL;')
	sqlite.run('PRAGMA synchronous = NORMAL;')

	return sqlite
}

/** Blocks until `path` exists, then gives its writer time to commit or to start waiting for the lock. */
function awaitWriter(path: string): void {
	const deadline = Date.now() + 10_000

	while (!existsSync(path) && Date.now() < deadline) {
		sleepSync(5)
	}

	sleepSync(250)
}

/** What `run` threw, or null. */
function attempt(run: () => void): Error | null {
	try {
		run()

		return null
	} catch (error) {
		return error instanceof Error ? error : new Error(String(error))
	}
}

/**
 * A read-then-write transaction (sum the counter, insert the next value) with the other process
 * writing between its read and its write. Returns the error, if any, and the rows afterwards.
 */
async function readThenWrite(
	behavior: 'deferred' | 'immediate',
): Promise<{ error: Error | null; rows: number[]; writerExit: number }> {
	const path = join(dir, `${behavior}.db`)
	const marker = join(dir, `${behavior}.writing`)
	const sqlite = openDatabase(path)
	sqlite.run('CREATE TABLE counter (n INTEGER NOT NULL)')
	sqlite.run('INSERT INTO counter (n) VALUES (1)')
	const db = drizzle({ client: sqlite })
	let writer: ReturnType<typeof spawn> | undefined

	const error = attempt(() => {
		db.transaction(
			(tx) => {
				const read = tx.get<{ total: number }>(sql`SELECT sum(n) AS total FROM counter`)
				writer = spawn([execPath, '-e', WRITER, path, marker], { stderr: 'pipe' })
				awaitWriter(marker)
				tx.run(sql`INSERT INTO counter (n) VALUES (${(read?.total ?? 0) + 1})`)
			},
			{ behavior },
		)
	})

	const writerExit = (await writer?.exited) ?? -1

	const rows = sqlite
		.query<{ n: number }, []>('SELECT n FROM counter ORDER BY rowid')
		.all()
		.map((row) => row.n)

	sqlite.close()

	return { error, rows, writerExit }
}

/** Where the string, template literal or comment starting at `index` ends. */
function skipEnd(source: string, index: number): number {
	const char = source[index]

	if (char === '/' && source[index + 1] === '/') {
		return source.indexOf('\n', index)
	}

	if (char === '/' && source[index + 1] === '*') {
		return source.indexOf('*/', index) + 1
	}

	let end = index + 1

	while (source[end] !== char) {
		end += source[end] === '\\' ? 2 : 1
	}

	return end
}

/** The `)` that closes the `(` at `open`. */
function closingParen(source: string, open: number): number {
	let depth = 0

	for (let index = open; index < source.length; index += 1) {
		const char = source[index]
		const pair = source.slice(index, index + 2)

		if (char === '"' || char === "'" || char === '`' || pair === '//' || pair === '/*') {
			index = skipEnd(source, index)
		} else if (char === '(') {
			depth += 1
		} else if (char === ')') {
			depth -= 1

			if (depth === 0) {
				return index
			}
		}
	}

	throw new Error(`unbalanced call at ${open}`)
}

/** Every `.transaction(…)` call in the app's source (specs aside): its file and its arguments. */
function appTransactions(): { file: string; call: string }[] {
	const root = join(import.meta.dir, '../../..')

	return [...new Glob('src/**/*.ts').scanSync({ cwd: root })].flatMap((file) => {
		if (file.endsWith('.spec.ts')) {
			return []
		}

		const source = readFileSync(join(root, file), 'utf8')

		return [...source.matchAll(/\.transaction\(/gu)].map((match) => {
			const open = match.index + match[0].length - 1

			return { file, call: source.slice(open, closingParen(source, open) + 1) }
		})
	})
}

describe('transactions', () => {
	beforeAll(() => {
		mkdirSync(dir, { recursive: true })
	})

	afterAll(() => {
		rmSync(dir, { recursive: true, force: true })
	})

	it('a deferred read-then-write fails once another process commits between its read and write', async () => {
		const { error, rows, writerExit } = await readThenWrite('deferred')

		// Drizzle wraps SQLite's error
		expect(error?.cause).toMatchObject({ code: 'SQLITE_BUSY_SNAPSHOT' })
		expect(writerExit).toBe(0)
		expect(rows).toEqual([1, 100])
	})

	it('an immediate one makes the other process wait, and both writes land', async () => {
		const { error, rows, writerExit } = await readThenWrite('immediate')

		expect(error).toBeNull()
		expect(writerExit).toBe(0)
		expect(rows).toEqual([1, 2, 100])
	})

	it('every transaction in the app starts with BEGIN IMMEDIATE', () => {
		const calls = appTransactions()

		const deferred = calls.flatMap(({ file, call }) =>
			/behavior: 'immediate',?\s*\},?\s*\)$/u.test(call) ? [] : [`${file}: ${call.slice(0, 60)}`],
		)

		expect(calls.length).toBeGreaterThanOrEqual(35)
		expect(deferred).toEqual([])
	})
})
