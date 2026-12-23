import { describe, expect, it } from 'bun:test'

// NewPipe's own description of its schema: `app/schemas/…AppDatabase/9.json` at v0.29.3
import upstream from '#tests/fixtures/newpipe-schema-9.json'

import { newUser } from '../imports/_fixtures'
import { seed } from './_fixtures'
import { exportedDatabase, select } from './_newpipe-database'

const { version, identityHash, entities } = upstream.database

/** The statements that make every table and index, as SQLite keeps them. */
const STATEMENTS = entities.flatMap(({ tableName, createSql, indices }) =>
	[createSql, ...indices.map((index) => index.createSql)].map((sql) =>
		sql.replace(' IF NOT EXISTS', '').replaceAll(/\$\{\w+\}/gu, tableName),
	),
)

const CREATED = `SELECT sql FROM sqlite_master
	WHERE name NOT LIKE 'sqlite_%' AND name <> 'room_master_table'`

describe('the schema of a NewPipe export', () => {
	it.each(['full', 'empty'])('is what NewPipe opens, for a library that is %s', async (kind) => {
		const user = await newUser()

		if (kind === 'full') {
			seed(user.id)
		}

		const source = await exportedDatabase(user)
		const created = select(source, CREATED).map(({ sql }) => sql)

		expect(entities).toHaveLength(12)
		expect(new Set(created)).toEqual(new Set(STATEMENTS))
		expect(created).toHaveLength(STATEMENTS.length)
		expect(select(source, 'PRAGMA user_version')).toEqual([{ user_version: version }])
		expect(select(source, 'SELECT * FROM room_master_table')).toEqual([
			{ id: 42, identity_hash: identityHash },
		])
		expect(select(source, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
		expect(select(source, 'PRAGMA foreign_key_check')).toEqual([])
	})

	it('has every table empty for an empty library', async () => {
		const source = await exportedDatabase(await newUser())

		for (const { tableName } of entities) {
			expect(select(source, `SELECT * FROM ${tableName}`)).toEqual([])
		}
	})
})
