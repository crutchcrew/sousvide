import { $ } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { digest, failure, OLDEST, seedBackups, snapshot } from '#tests/helpers/backups'
import { createTestDb } from '#tests/setup/db'

import { runBackup } from './backup'

const root = mkdtempSync(join(tmpdir(), 'sousvide-backup-check-constraints-'))

const { sqlite, db } = createTestDb(join(root, 'live.db'))

/** Rates a video 7, which the `video_ratings` CHECK forbids, with enforcement off, as a manual edit would. */
async function rateOutOfRange(): Promise<void> {
	const user = await userRowFactory.transient({ db }).create()
	const video = await videoFactory.transient({ db }).create()

	sqlite.run('PRAGMA ignore_check_constraints = ON')
	sqlite.run('INSERT INTO video_ratings (userId, videoId, value, ratedAt) VALUES (?, ?, 7, 0)', [
		user.id,
		video.id,
	])
	sqlite.run('PRAGMA ignore_check_constraints = OFF')
}

/** Deletes out-of-range ratings, as an operator repairing the data would. */
function repair(): void {
	sqlite.run('DELETE FROM video_ratings WHERE value NOT IN (-1, 0, 1)')
}

describe('runBackup with CHECK constraint violations', () => {
	let dir: string
	let originals: Record<string, string>

	beforeAll(async () => {
		const user = await userRowFactory.transient({ db }).create()
		const video = await videoFactory.transient({ db }).create()
		sqlite.run('INSERT INTO video_ratings (userId, videoId, value, ratedAt) VALUES (?, ?, 1, 0)', [
			user.id,
			video.id,
		])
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

	it('rejects the copy and leaves every existing backup alone', async () => {
		await rateOutOfRange()

		const error = await failure(runBackup(sqlite, dir))

		expect(`${error}`).toContain('integrity_check failed')
		expect(`${error}`).toContain('CHECK constraint failed in video_ratings')
		expect(await snapshot(dir)).toEqual(originals)
	})

	it('keeps a copy with no violations', async () => {
		const result = await runBackup(sqlite, dir)
		const copy = new Database(result.path, { readonly: true })

		try {
			expect(copy.query('SELECT value FROM video_ratings').all()).toEqual([{ value: 1 }])
		} finally {
			copy.close()
		}

		expect(await snapshot(dir)).toEqual({
			...Object.fromEntries(Object.entries(originals).filter(([name]) => name !== OLDEST)),
			[basename(result.path)]: await digest(result.path),
		})
	})

	it('rotates normally once the out-of-range rating is repaired', async () => {
		await rateOutOfRange()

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
