import { Glob } from 'bun'
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'

import { userRowFactory } from '#tests/factories/user'
import { withUmask } from '#tests/helpers/temp'
import { createTestDb } from '#tests/setup/db'

import { runBackup } from './backup'

const { sqlite, db } = createTestDb()

/** The permission bits of `path` in octal, `600` for an owner-only file. */
function permissions(path: string): string {
	return (statSync(path).mode % 0o1000).toString(8)
}

/**
 * Runs a backup into `dir` and returns the modes of the backup directory, of the staging directory and
 * the copy in it as `VACUUM INTO` left them, and of the finished backup.
 */
async function backupModes(dir: string): Promise<Record<string, string>> {
	const run = sqlite.run.bind(sqlite)
	const staging: string[] = []
	const staged: string[] = []

	const spy = spyOn(sqlite, 'run').mockImplementation((...args: Parameters<typeof sqlite.run>) => {
		const changes = run(...args)

		for (const name of new Glob('*.partial').scanSync({ cwd: dir, onlyFiles: false })) {
			staging.push(permissions(join(dir, name)))

			for (const copy of new Glob('*').scanSync({ cwd: join(dir, name) })) {
				staged.push(permissions(join(dir, name, copy)))
			}
		}

		return changes
	})

	try {
		const { path } = await runBackup(sqlite, dir)

		return {
			dir: permissions(dir),
			staging: staging.join(','),
			partial: staged.join(','),
			backup: permissions(path),
		}
	} finally {
		spy.mockRestore()
	}
}

describe.each([
	['022', 0o022],
	['077', 0o077],
])('backup files under umask %s', (_, mask) => {
	let root: string

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), 'sousvide-backup-modes-'))
		await userRowFactory.transient({ db }).create()
	})

	afterEach(() => {
		rmSync(root, { recursive: true, force: true })
	})

	it('creates the backup directory, the staging copy and the backup owner-only', async () => {
		// An external destination whose parent is missing too.
		const dir = join(root, 'external', 'backups')

		expect(await withUmask(mask, async () => backupModes(dir))).toEqual({
			dir: '700',
			staging: '700',
			partial: '600',
			backup: '600',
		})
		expect(permissions(join(root, 'external'))).toBe('700')
	})

	it('keeps later backups in the directory it made owner-only', async () => {
		const dir = join(root, 'backups')
		await withUmask(mask, async () => backupModes(dir))

		expect(await withUmask(mask, async () => backupModes(dir))).toEqual({
			dir: '700',
			staging: '700',
			partial: '600',
			backup: '600',
		})
	})

	it("still backs up into an existing directory under a umask that drops the owner's own bits", async () => {
		const dir = join(root, 'existing')
		mkdirSync(dir)
		chmodSync(dir, 0o700)

		expect(await withUmask(0o277, async () => backupModes(dir))).toEqual({
			dir: '700',
			staging: '700',
			partial: '600',
			backup: '600',
		})
	})

	it("leaves an operator's existing backup directory at its mode and warns once", async () => {
		const dir = join(root, 'operator-backups')
		mkdirSync(dir)
		chmodSync(dir, 0o755)
		const warn = spyOn(invariant, 'warn').mockReturnValue()

		try {
			const first = await withUmask(mask, async () => backupModes(dir))
			const second = await withUmask(mask, async () => backupModes(dir))

			expect(first).toEqual({ dir: '755', staging: '700', partial: '600', backup: '600' })
			expect(second).toEqual({ dir: '755', staging: '700', partial: '600', backup: '600' })
			expect(warn).toHaveBeenCalledTimes(1)
			expect(`${warn.mock.calls[0]?.[0]}`).toContain(`${dir} is open to other users (mode 0755)`)
		} finally {
			warn.mockRestore()
		}
	})

	it("doesn't warn about an existing directory only its owner and group can reach", async () => {
		const dir = join(root, 'group-backups')
		mkdirSync(dir)
		chmodSync(dir, 0o750)
		const warn = spyOn(invariant, 'warn').mockReturnValue()

		try {
			expect(await withUmask(mask, async () => backupModes(dir))).toEqual({
				dir: '750',
				staging: '700',
				partial: '600',
				backup: '600',
			})
			expect(warn).not.toHaveBeenCalled()
		} finally {
			warn.mockRestore()
		}
	})
})
