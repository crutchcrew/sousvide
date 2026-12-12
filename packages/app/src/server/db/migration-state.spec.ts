import { env, spawnSync } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'

import { engineSchemaProblem, pendingMigrations } from './migration-state'

/*
 * `sousvide-admin` and the engine's `migrations` feature: behind the engine the CLI must not run
 * drizzle's migrator against the live database (the engine migrates it at boot), so it checks the
 * schema and refuses when it isn't this version's. Without the engine it migrates, as before.
 */

const APP = join(import.meta.dir, '../../..')

const MIGRATIONS = join(APP, 'src/db/migrations')

const ALL = readdirSync(MIGRATIONS)
	.filter((name) => existsSync(join(MIGRATIONS, name, 'migration.sql')))
	.toSorted()

const LATEST = ALL.at(-1) ?? ''

const root = join(tmpdir(), `sousvide-migration-state-${crypto.randomUUID()}`)

/** Every migration but the newest, as an instance on the previous version has them. */
const PREVIOUS = join(root, 'previous-migrations')

/** A new database file migrated with `folder`, as the app or the engine leave it. */
function migrated(name: string, folder = MIGRATIONS): string {
	const path = join(root, `${name}.db`)
	const sqlite = new Database(path, { create: true })

	try {
		sqlite.run('PRAGMA journal_mode = WAL;')
		migrate(drizzle({ client: sqlite }), { migrationsFolder: folder })
	} finally {
		sqlite.close()
	}

	return path
}

/** `__drizzle_migrations`' names and the schema, to show the file didn't change. */
function state(path: string) {
	const sqlite = new Database(path, { readonly: true })

	try {
		return {
			applied: sqlite
				.query<{ name: string }, []>('SELECT name FROM __drizzle_migrations ORDER BY id')
				.all()
				.map(({ name }) => name),
			schema: sqlite
				.query<{ sql: string }, []>(
					'SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name',
				)
				.all()
				.map(({ sql }) => sql),
		}
	} finally {
		sqlite.close()
	}
}

/** Runs `sousvide-admin promote nobody` against `path`, with `owns` as the engine's features (none: no engine). */
function admin(path: string, owns = '') {
	const result = spawnSync([execPath, 'scripts/admin.ts', 'promote', 'nobody'], {
		cwd: APP,
		env: {
			PATH: env.PATH ?? '',
			HOME: env.HOME ?? '',
			SOUSVIDE_DATABASE_PATH: path,
			SOUSVIDE_MIGRATIONS_PATH: MIGRATIONS,
			SOUSVIDE_ENGINE_OWNS: owns,
		},
		stdout: 'pipe',
		stderr: 'pipe',
	})

	return {
		code: result.exitCode,
		output: `${result.stdout.toString()}${result.stderr.toString()}`,
	}
}

describe('migration state behind the engine', () => {
	beforeAll(() => {
		mkdirSync(root, { recursive: true })
		cpSync(MIGRATIONS, PREVIOUS, { recursive: true })
		rmSync(join(PREVIOUS, LATEST), { recursive: true })
	})

	afterAll(() => {
		rmSync(root, { recursive: true, force: true })
	})

	describe('pendingMigrations', () => {
		it('lists none for a database with every migration', () => {
			expect(pendingMigrations(migrated('current'), MIGRATIONS)).toEqual([])
		})

		it('lists the ones a previous version lacks, in order', () => {
			expect(pendingMigrations(migrated('previous', PREVIOUS), MIGRATIONS)).toEqual([LATEST])
		})

		it('lists every migration for a database never migrated', () => {
			const path = join(root, 'empty.db')
			new Database(path, { create: true }).close()

			expect(pendingMigrations(path, MIGRATIONS)).toEqual(ALL)
		})
	})

	describe('engineSchemaProblem', () => {
		it('refuses a missing database without creating it', () => {
			const path = join(root, 'missing.db')

			expect(engineSchemaProblem(path, MIGRATIONS)).toContain(`No database at ${path} yet`)
			expect(existsSync(path)).toBe(false)
		})

		it('names the migrations the engine still has to apply', () => {
			expect(engineSchemaProblem(migrated('behind', PREVIOUS), MIGRATIONS)).toContain(
				`doesn't have this migration of this version yet: ${LATEST}.`,
			)
		})

		it('lets a current database through', () => {
			expect(engineSchemaProblem(migrated('through'), MIGRATIONS)).toBeNull()
		})
	})

	describe('sousvide-admin', () => {
		it('migrates the database itself without the engine, as before', () => {
			const path = migrated('alone', PREVIOUS)
			const { code, output } = admin(path)

			expect(output).toContain('No user named "nobody".')
			expect(code).toBe(1)
			expect(state(path).applied).toEqual(ALL)
		})

		it("doesn't migrate a database the engine owns, and says why", () => {
			const path = migrated('owned', PREVIOUS)
			const before = state(path)
			const { code, output } = admin(path, 'proxy,migrations,jobs:db-maintenance')

			expect(code).toBe(1)
			expect(output).toContain(`doesn't have this migration of this version yet: ${LATEST}.`)
			expect(output).toContain('sousvide-engine applies them when the instance starts')
			expect(state(path)).toEqual(before)
		})

		it("doesn't create a database the engine hasn't created yet", () => {
			const path = join(root, 'not-yet.db')
			const { code, output } = admin(path, 'migrations')

			expect(code).toBe(1)
			expect(output).toContain(`No database at ${path} yet`)
			expect(existsSync(path)).toBe(false)
		})

		it('runs its command on a database the engine has migrated', () => {
			const path = migrated('ready')
			const before = state(path)
			const { code, output } = admin(path, 'migrations')

			expect(output).toContain('No user named "nobody".')
			expect(code).toBe(1)
			expect(state(path)).toEqual(before)
		})

		it('still migrates when the engine runs without the migrations feature', () => {
			const path = migrated('partial-engine', PREVIOUS)
			const { output } = admin(path, 'proxy,jobs:cache-prune')

			expect(output).toContain('No user named "nobody".')
			expect(state(path).applied).toEqual(ALL)
		})
	})
})
