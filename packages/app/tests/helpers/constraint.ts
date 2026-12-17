/**
 * The SQLite constraint a write broke: the message of the `SQLiteError` under drizzle's `Failed
 * query`, so a spec can tell which index refused the row. Null when the write went through; any
 * other error is rethrown.
 */

import { SQLiteError } from 'bun:sqlite'

/** For a synchronous write. */
export function brokenConstraint(run: () => void): string | null {
	try {
		run()
	} catch (error) {
		if (error instanceof Error && error.cause instanceof SQLiteError) {
			return error.cause.message
		}

		throw error
	}

	return null
}

/** For an asynchronous write: pass the promise it returned. */
export async function rejectedConstraint(pending: Promise<object>): Promise<string | null> {
	try {
		await pending
	} catch (error) {
		if (error instanceof Error && error.cause instanceof SQLiteError) {
			return error.cause.message
		}

		throw error
	}

	return null
}
