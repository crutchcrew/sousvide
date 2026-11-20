import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { usersTable } from './users'

/**
 * Users whose subscriptions import is still fetching channels and feeds. While a row exists the
 * feed pages show the import's progress instead of fetching inline; the jobs module resumes every
 * row on startup, so a restart mid-import picks up where it left off.
 */
export const importWarmupsTable = sqliteTable('import_warmups', {
	userId: text()
		.primaryKey()
		.references(() => usersTable.id, { onDelete: 'cascade' }),
	/** Identifies the run that owns the row: a newer import for the same user replaces it. */
	startedAt: integer({ mode: 'timestamp_ms' }).notNull(),
})
