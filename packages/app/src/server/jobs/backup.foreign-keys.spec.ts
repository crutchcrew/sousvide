import { $ } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { digest, failure, OLDEST, seedBackups, snapshot } from '#tests/helpers/backups'
import { createTestDb } from '#tests/setup/db'

import { runBackup } from './backup'

const root = mkdtempSync(join(tmpdir(), 'sousvide-backup-foreign-keys-'))

const { sqlite, db } = createTestDb(join(root, 'live.db'))

/** Gives a new user `count` playlists, then deletes the user with foreign keys off, as a manual edit would. */
async function orphanPlaylists(count: number): Promise<void> {
	const user = await userRowFactory.transient({ db }).create()
	await playlistFactory.transient({ db }).createList(count, { userId: user.id })

	sqlite.run('PRAGMA foreign_keys = OFF')
	sqlite.run('DELETE FROM users WHERE id = ?', [user.id])
	sqlite.run('PRAGMA foreign_keys = ON')
}

/** Deletes playlists whose user is gone, as an operator repairing the data would. */
function repair(): void {
	sqlite.run('DELETE FROM playlists WHERE userId NOT IN (SELECT id FROM users)')
}

describe('runBackup with foreign key violations', () => {
	let dir: string
	let originals: Record<string, string>

	beforeAll(async () => {
		const user = await userRowFactory.transient({ db }).create()
		await playlistFactory.transient({ db }).createList(2, { userId: user.id })
	})

	afterAll(async () => {
		sqlite.close()
		await $`rm -rf ${root}`
	})

	beforeEach(async () => {
		dir = join(root, crypto.randomUUID())
		await seedBackups(sqlite, dir)
		originals = await snapshot(dir)
	})

	afterEach(repair)

	it('rejects the copy, names the first 10 violations and leaves every existing backup alone', async () => {
		await orphanPlaylists(11)
		const violations = sqlite.query('PRAGMA foreign_key_check').all()

		const error = await failure(runBackup(sqlite, dir))

		expect(violations).toHaveLength(11)
		expect(`${error}`).toContain('foreign_key_check failed')
		expect(`${error}`).toEndWith(`First 10: ${JSON.stringify(violations.slice(0, 10))}`)
		expect(await snapshot(dir)).toEqual(originals)
	})

	it('keeps a copy with no violations', async () => {
		const result = await runBackup(sqlite, dir)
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
		await orphanPlaylists(3)

		expect(await failure(runBackup(sqlite, dir))).not.toBeNull()

		repair()

		const result = await runBackup(sqlite, dir)
		const kept = Object.entries(originals).filter(([name]) => name !== OLDEST)

		expect(result.pruned).toBe(1)
		expect(await snapshot(dir)).toEqual({
			...Object.fromEntries(kept),
			[basename(result.path)]: await digest(result.path),
		})
	})
})
