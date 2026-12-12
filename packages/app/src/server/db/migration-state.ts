import { Database } from 'bun:sqlite'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/*
 * Whether a database has every migration of this version, read without changing it. Behind
 * sousvide-engine with its `migrations` feature, the engine migrates the database before Bun starts
 * (`engine/src/db/migrate.rs`, which applies them as drizzle's migrator does). The image's
 * `sousvide-admin` runs beside it, so it must not run drizzle's migrator against the live file: it
 * checks here instead and refuses when the schema isn't this version's.
 */

/** drizzle-kit's migration folders in `folder` (each holds a `migration.sql`), in the order drizzle applies them. */
function migrationNames(folder: string): string[] {
	return readdirSync(folder, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && existsSync(join(folder, entry.name, 'migration.sql')))
		.map((entry) => entry.name)
		.toSorted()
}

/** The migration names `__drizzle_migrations` records, or none when the table (or its `name` column) is missing. */
function appliedNames(database: Database): Set<string> {
	const table = database
		.query<{ name: string }, []>(
			"SELECT name FROM pragma_table_info('__drizzle_migrations') WHERE name = 'name'",
		)
		.get()

	if (table === null) {
		return new Set()
	}

	const rows = database
		.query<{ name: string | null }, []>('SELECT name FROM __drizzle_migrations')
		.all()

	return new Set(rows.flatMap(({ name }) => (name === null ? [] : [name])))
}

/**
 * The migrations in `folder` that the database at `path` hasn't applied, in order. A migration is
 * applied when `__drizzle_migrations` has a row with its folder's name, as drizzle decides. Opens
 * the file read-only, so it never creates, migrates or locks it.
 */
export function pendingMigrations(path: string, folder: string): string[] {
	const database = new Database(path, { readonly: true })

	try {
		const applied = appliedNames(database)

		return migrationNames(folder).filter((name) => !applied.has(name))
	} finally {
		database.close()
	}
}

/**
 * Why a command must not use the database at `path` while the engine owns its migrations, or `null`
 * when it may: the file must exist and have every migration in `folder`.
 */
export function engineSchemaProblem(path: string, folder: string): string | null {
	if (!existsSync(path)) {
		return `No database at ${path} yet. sousvide-engine creates and migrates it when the instance starts: start it, then run this command again.`
	}

	const pending = pendingMigrations(path, folder)

	if (pending.length === 0) {
		return null
	}

	return `The database at ${path} doesn't have ${pending.length === 1 ? 'this migration' : `these ${pending.length} migrations`} of this version yet: ${pending.join(', ')}. sousvide-engine applies them when the instance starts (it owns migrations), so this command won't: restart the instance on this version, then run the command again.`
}
