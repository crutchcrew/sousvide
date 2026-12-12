import type { Database } from 'bun:sqlite'

import { invariant } from '@crutchcrew/invariant'

/**
 * Throws if `PRAGMA foreign_key_check` finds any row in `sqlite` that points at a missing parent,
 * naming the first 10. Startup refuses such a database, and the backup job refuses such a copy, so
 * both use this one check: a backup is only good if the app will start on it.
 */
export function assertForeignKeys(sqlite: Database, context: string): void {
	const violations = sqlite.query('PRAGMA foreign_key_check').all()

	invariant(violations.length === 0, () => `${context}: ${JSON.stringify(violations.slice(0, 10))}`)
}
