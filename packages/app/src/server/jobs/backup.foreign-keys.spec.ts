import { $ } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { basename, join } from 'node:path'

import { digest, failure, OLDEST, seedBackups, snapshot } from '#tests/helpers/backups'

import { runBackup } from './backup'

describe('runBackup with foreign key violations', () => {
	let root: string
	let healthyPath: string
	let dir: string
	let originals: Record<string, string>

	/** Copies the healthy source to a new file and returns its path. */
	function copyOfHealthy(): string {
		const path = join(root, `${crypto.randomUUID()}.db`)
		const healthy = new Database(healthyPath)

		try {
			healthy.run(`VACUUM INTO '${path}'`)
		} finally {
			healthy.close()
		}

		return path
	}

	/**
	 * A copy of the healthy source whose second user was deleted with foreign keys off, leaving
	 * eleven playlists (rows 3 to 13) that point at nobody. The pages are sound, so only
	 * `foreign_key_check` sees it.
	 */
	function orphanedSource(): string {
		const path = copyOfHealthy()
		const orphaned = new Database(path)

		try {
			orphaned.run('PRAGMA foreign_keys = OFF')
			orphaned.run('INSERT INTO users (id) VALUES (2)')
			orphaned.run(
				`INSERT INTO playlists (user_id) VALUES ${Array.from({ length: 11 }, () => '(2)').join(', ')}`,
			)
			orphaned.run('DELETE FROM users WHERE id = 2')
		} finally {
			orphaned.close()
		}

		return path
	}

	/** Runs one backup of the database at `source`. */
	async function backUp(source: string): ReturnType<typeof runBackup> {
		const db = new Database(source)

		try {
			return await runBackup(db, dir)
		} finally {
			db.close()
		}
	}

	beforeAll(async () => {
		root = `/tmp/backup-foreign-keys-${Date.now()}-${Math.random().toString(36).slice(2)}`
		await $`mkdir -p ${root}`
		healthyPath = join(root, 'healthy.db')

		const healthy = new Database(healthyPath, { create: true })

		try {
			healthy.run('PRAGMA journal_mode = WAL')
			healthy.run('CREATE TABLE users (id INTEGER PRIMARY KEY)')
			healthy.run(
				'CREATE TABLE playlists (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id))',
			)
			healthy.run('INSERT INTO users (id) VALUES (1)')
			healthy.run('INSERT INTO playlists (user_id) VALUES (1), (1)')
		} finally {
			healthy.close()
		}
	})

	afterAll(async () => {
		await $`rm -rf ${root}`
	})

	beforeEach(async () => {
		dir = join(root, crypto.randomUUID())

		const healthy = new Database(healthyPath)

		try {
			await seedBackups(healthy, dir)
		} finally {
			healthy.close()
		}

		originals = await snapshot(dir)
	})

	it('rejects the copy, names the first 10 violations and leaves every existing backup alone', async () => {
		const error = await failure(backUp(orphanedSource()))

		const first10 = Array.from({ length: 10 }, (_, i) => ({
			table: 'playlists',
			rowid: i + 3,
			parent: 'users',
			fkid: 0,
		}))

		expect(String(error)).toContain('foreign_key_check failed')
		expect(String(error)).toEndWith(`First 10: ${JSON.stringify(first10)}`)
		expect(await snapshot(dir)).toEqual(originals)
	})

	it('keeps a copy with no violations', async () => {
		const result = await backUp(copyOfHealthy())
		const copy = new Database(result.path, { readonly: true })

		try {
			expect(copy.query('PRAGMA foreign_key_check').all()).toEqual([])
			expect(copy.query('SELECT count(*) AS n FROM playlists').get()).toEqual({ n: 2 })
		} finally {
			copy.close()
		}

		expect(Object.keys(await snapshot(dir))).toContain(basename(result.path))
	})

	it('rotates normally once the orphaned rows are repaired', async () => {
		const source = orphanedSource()

		expect(await failure(backUp(source))).not.toBeNull()

		const repair = new Database(source)

		try {
			repair.run('DELETE FROM playlists WHERE user_id NOT IN (SELECT id FROM users)')
		} finally {
			repair.close()
		}

		const result = await backUp(source)
		const kept = Object.entries(originals).filter(([name]) => name !== OLDEST)

		expect(result.pruned).toBe(1)
		expect(await snapshot(dir)).toEqual({
			...Object.fromEntries(kept),
			[basename(result.path)]: await digest(result.path),
		})
	})
})
