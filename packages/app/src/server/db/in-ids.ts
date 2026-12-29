import { sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'

/**
 * `column in ids` with the list as a single parameter. For lists of hundreds: `inArray` writes a
 * placeholder for each id, which takes longer than the query, and SQLite caps how many there can be.
 */
export function inIds(column: SQLiteColumn, ids: readonly string[]): SQL {
	return sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`
}
