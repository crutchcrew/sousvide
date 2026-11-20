import { Database } from 'bun:sqlite'
import path from 'node:path'

import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function createTestDb() {
	const sqlite = new Database(':memory:')
	sqlite.run('PRAGMA journal_mode = WAL;')
	const db = drizzle({ client: sqlite })
	migrate(db, { migrationsFolder: path.join(import.meta.dir, '../../src/db/migrations') })
	const violations = sqlite.query('PRAGMA foreign_key_check').all()

	if (violations.length > 0) {
		throw new Error(`FK violations: ${JSON.stringify(violations)}`)
	}

	sqlite.run('PRAGMA foreign_keys = ON;')

	return { sqlite, db }
}

export type TestDb = ReturnType<typeof createTestDb>['db']
