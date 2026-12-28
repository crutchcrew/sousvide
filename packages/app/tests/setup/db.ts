import { Database } from 'bun:sqlite'
import path from 'node:path'

import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'

let migratedSnapshot: Uint8Array | undefined

function snapshot(): Uint8Array {
	if (migratedSnapshot !== undefined) {
		return migratedSnapshot
	}

	const sqlite = new Database(':memory:')
	const db = drizzle({ client: sqlite })

	migrate(db, { migrationsFolder: path.join(import.meta.dir, '../../src/db/migrations') })

	const violations = sqlite.query('PRAGMA foreign_key_check').all()

	if (violations.length > 0) {
		sqlite.close()
		throw new Error(`FK violations: ${JSON.stringify(violations)}`)
	}

	migratedSnapshot = sqlite.serialize()
	sqlite.close()

	return migratedSnapshot
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function createTestDb() {
	const sqlite = Database.deserialize(snapshot())
	sqlite.run('PRAGMA foreign_keys = ON;')
	const db = drizzle({ client: sqlite })

	return { sqlite, db }
}

export type TestDb = ReturnType<typeof createTestDb>['db']
