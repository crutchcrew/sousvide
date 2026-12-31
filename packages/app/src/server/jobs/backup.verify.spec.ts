import { $, file } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import process from 'node:process'

import { digest, failure, OLDEST, seedBackups, snapshot } from '#tests/helpers/backups'

import { runBackup } from './backup'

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

	/** Runs one backup of the database at `path`. */
	async function backUp(path: string = srcPath): ReturnType<typeof runBackup> {
		const src = new Database(path)

		try {
			return await runBackup(src, dir)
		} finally {
			src.close()
		}
	}

	it.each([
		{ kind: 'opened as :memory:', open: (): Database => new Database(':memory:') },
		{
			kind: 'loaded from bytes',
			open: (): Database => {
				using source = new Database(srcPath)

				return Database.deserialize(source.serialize())
			},
		},
	])(
		'refuses an in-memory database $kind, whose copy would be an empty one, and keeps the older backups',
		async ({ open }) => {
			using src = open()

			const error = await failure(runBackup(src, dir))

			expect(error?.message).toContain('in-memory database')
			expect(await snapshot(dir)).toEqual(originals)
		},
	)

	it('leaves every existing backup alone when the copy fails partway', async () => {
		const damagedPath = join(root, 'damaged.db')
		const damaged = new Database(damagedPath, { create: true })

		try {
			damaged.run('CREATE TABLE notes (id INTEGER PRIMARY KEY, body BLOB NOT NULL)')
			damaged.run(
				'WITH RECURSIVE ids (id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM ids LIMIT 500) INSERT INTO notes SELECT id, zeroblob(1000) FROM ids',
			)
		} finally {
			damaged.close()
		}

		// A page in the middle of the table, so SQLite has copied the rows before it when it gets there.
		const bytes = readFileSync(damagedPath)
		const middle = Math.floor(bytes.length / 4096 / 2) * 4096
		writeFileSync(damagedPath, bytes.fill(0xff, middle, middle + 4096))

		const error = await failure(backUp(damagedPath))

		expect(`${error}`).toBe('Error: database disk image is malformed')
		expect(await snapshot(dir)).toEqual(originals)
	})

	it('fails and leaves every existing backup alone when the worker stops early', async () => {
		process.once('worker', (worker) => {
			// oxlint-disable-next-line eslint/no-void -- The backup waits for the worker to end.
			void worker.terminate()
		})

		const error = await failure(backUp())

		expect(`${error}`).toContain('the worker stopped before it verified')
		expect(await snapshot(dir)).toEqual(originals)
	})

	it("leaves another run's staging copy alone when both start in the same second", async () => {
		const name = 'sousvide-2026-03-01T02-00-00.db'
		const taken = join(dir, `${name}.partial`)
		mkdirSync(taken)
		writeFileSync(join(taken, name), 'still being written')
		setSystemTime(new Date('2026-03-01T02:00:00Z'))

		try {
			const error = await failure(backUp())

			expect(`${error}`).toContain('EEXIST')
			expect(readFileSync(join(taken, name), 'utf8')).toBe('still being written')
			expect(await snapshot(dir)).toEqual(originals)
		} finally {
			setSystemTime()
		}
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
		const result = await backUp()
		const kept = Object.entries(before).filter(([name]) => name !== OLDEST && name !== abandoned)

		expect(await snapshot(dir)).toEqual({
			...Object.fromEntries(kept),
			[basename(result.path)]: await digest(result.path),
		})
	})
})
