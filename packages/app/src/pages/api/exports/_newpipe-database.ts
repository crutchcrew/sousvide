import { Database } from 'bun:sqlite'

import { unzipSync } from 'fflate'

import type { SqliteRow } from '#/features/import/server/formats/common'
import type { User } from '#/server/user'

import { exported } from './_fixtures'

/** The database in the user's NewPipe export. */
export async function exportedDatabase(user: User, types?: string): Promise<Database> {
	const response = await exported(user, 'newpipe', types)
	const files = unzipSync(await response.bytes())

	// NewPipe restores settings from any other file it knows, over the user's own.
	if (Object.keys(files).join(',') !== 'newpipe.db') {
		throw new Error(`Expected only newpipe.db in the ZIP, got ${Object.keys(files).join(', ')}`)
	}

	return Database.deserialize(files['newpipe.db'])
}

export function select(source: Database, sql: string): SqliteRow[] {
	return source.query<SqliteRow, []>(sql).all()
}
