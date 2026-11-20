import type { SQLiteBunDatabase, SQLiteBunTransaction } from 'drizzle-orm/bun-sqlite'

/**
 * Union of a database connection and an open transaction. bun:sqlite is synchronous, so writes
 * are called with `.run()` (no Promise). Reads use the drizzle query builder which returns
 * thenables — `await` them even though the underlying I/O is sync.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export type LibraryDb = SQLiteBunDatabase<any> | SQLiteBunTransaction<any>
