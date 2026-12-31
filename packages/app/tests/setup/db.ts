import { Database } from 'bun:sqlite'
import { writeFileSync } from 'node:fs'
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

/** An empty migrated database: in memory, or in the new file `filename` for code that opens it by path. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function createTestDb(filename?: string) {
	let sqlite: Database

	if (filename === undefined) {
		sqlite = Database.deserialize(snapshot())
	} else {
		writeFileSync(filename, snapshot())
		sqlite = new Database(filename)
	}

	sqlite.run('PRAGMA foreign_keys = ON;')
	const db = drizzle({ client: sqlite })

	return { sqlite, db }
}

export type TestDb = ReturnType<typeof createTestDb>['db']
