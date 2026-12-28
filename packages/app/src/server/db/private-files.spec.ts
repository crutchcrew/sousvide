import { spawn } from 'bun'
import { describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { env, execPath } from 'node:process'

import { type } from 'arktype'

/** The modes the startup script reports, in octal. */
const Modes = type({ dir: 'string', db: 'string', wal: 'string', shm: 'string' })

const MIGRATIONS = resolve(import.meta.dir, '../../db/migrations')

// Runs in a fresh process, as server startup does: sets the requested umask inside the child so
// tests can run concurrently without mutating the parent's umask, opens the database through
// `./index` (which runs the migrations), writes a row so SQLite has its WAL and SHM files, and
// reports their modes while the connection still holds them open.
const STARTUP = `
import { statSync } from 'node:fs'
import { dirname } from 'node:path'
process.umask(Number.parseInt(process.env.TEST_UMASK, 8))
const { sqlite, closeDb } = await import('./index')
sqlite.run('CREATE TABLE IF NOT EXISTS probe (n INTEGER)')
sqlite.run('INSERT INTO probe VALUES (1)')
const path = process.env.SOUSVIDE_DATABASE_PATH
const mode = (file) => (statSync(file).mode % 0o1000).toString(8)
console.log('modes ' + JSON.stringify({ dir: mode(dirname(path)), db: mode(path), wal: mode(path + '-wal'), shm: mode(path + '-shm') }))
closeDb()
`

/** Starts the database the way the server does under `mask`, and returns the modes it reported. */
async function startup(mask: number, databasePath: string): Promise<typeof Modes.infer> {
	const child = spawn([execPath, '--no-env-file', '-e', STARTUP], {
		cwd: import.meta.dir,
		env: {
			PATH: env.PATH,
			TEST_UMASK: mask.toString(8),
			SOUSVIDE_DATABASE_PATH: databasePath,
			SOUSVIDE_MIGRATIONS_PATH: MIGRATIONS,
			SOUSVIDE_AUTH_SECRETS: 'test-only-auth-secret-0123456789abcdef',
		},
		stdout: 'pipe',
		stderr: 'pipe',
	})

	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	])

	const prefix = 'modes '

	const output =
		stdout
			.split('\n')
			.find((line) => line.startsWith(prefix))
			?.slice(prefix.length) ?? ''

	if (exitCode !== 0) {
		throw new Error(`startup failed (${exitCode}): ${stderr}`)
	}

	return Modes.assert(JSON.parse(output))
}

async function withTempRoot(run: (root: string) => Promise<void>): Promise<void> {
	const root = mkdtempSync(join(tmpdir(), 'sousvide-db-modes-'))

	try {
		await run(root)
	} finally {
		rmSync(root, { recursive: true, force: true })
	}
}

describe.each([
	['022', 0o022],
	['077', 0o077],
])('database files under umask %s', (_, mask) => {
	it.concurrent('creates a missing data directory, the database, WAL and SHM owner-only on first startup', async () => {
		await withTempRoot(async (root) => {
			const databasePath = join(root, 'data', 'sousvide.db')

			expect(await startup(mask, databasePath)).toEqual({
				dir: '700',
				db: '600',
				wal: '600',
				shm: '600',
			})
		})
	})

	it.concurrent("creates the database, WAL and SHM owner-only in an operator's directory, leaving its mode", async () => {
		await withTempRoot(async (root) => {
			const dir = join(root, 'operator')
			mkdirSync(dir)
			chmodSync(dir, 0o755)

			expect(await startup(mask, join(dir, 'sousvide.db'))).toEqual({
				dir: '755',
				db: '600',
				wal: '600',
				shm: '600',
			})
		})
	})

	it.concurrent("creates them owner-only and writable under a umask that drops the owner's own bits", async () => {
		await withTempRoot(async (root) => {
			const dir = join(root, 'existing')
			mkdirSync(dir)
			chmodSync(dir, 0o700)

			const [existing, missing] = await Promise.all([
				startup(0o277, join(dir, 'sousvide.db')),
				startup(0o277, join(root, 'missing', 'sousvide.db')),
			])

			expect(existing).toEqual({ dir: '700', db: '600', wal: '600', shm: '600' })
			expect(missing).toEqual({ dir: '700', db: '600', wal: '600', shm: '600' })
		})
	})

	it.concurrent('keeps them owner-only on a restart, with the WAL and SHM made again', async () => {
		await withTempRoot(async (root) => {
			const databasePath = join(root, 'data', 'sousvide.db')
			await startup(mask, databasePath)

			expect(await startup(mask, databasePath)).toEqual({
				dir: '700',
				db: '600',
				wal: '600',
				shm: '600',
			})
		})
	})

	it.concurrent('leaves a database the operator put in place at the mode they chose', async () => {
		await withTempRoot(async (root) => {
			// A database restored by hand from a copy, with the mode the operator gave it.
			const dir = join(root, 'operator')
			mkdirSync(dir)
			chmodSync(dir, 0o750)
			const databasePath = join(dir, 'sousvide.db')
			const source = join(root, 'source')
			mkdirSync(source)
			await startup(mask, join(source, 'sousvide.db'))
			writeFileSync(databasePath, readFileSync(join(source, 'sousvide.db')))
			chmodSync(databasePath, 0o640)

			// SQLite gives the WAL and SHM the database file's mode.
			expect(await startup(mask, databasePath)).toEqual({
				dir: '750',
				db: '640',
				wal: '640',
				shm: '640',
			})
		})
	})
})
