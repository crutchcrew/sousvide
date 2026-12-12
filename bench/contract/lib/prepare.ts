/* One seeded database for a profile, with the scripts' rows and minted credentials, copied per stack. */
import { $, spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { join } from 'node:path'

import { prepareDataDir } from '../../lib/database'
import { APP_DIR, appEnv, BENCH_DIR } from '../../lib/env'
import { readOwnJson } from '../../lib/json'
import type { Profile, Script } from './script'
import type { StackName } from './stacks'
import { ADMIN_ID, type Credentials } from './users'

export interface Prepared {
	/** Each stack's data directory, holding its own copy of the database. */
	dirs: Record<StackName, string>
	credentials: Credentials
}

function applySetup(database: string, scripts: Script[]): void {
	const sqlite = new Database(database)

	try {
		sqlite.run(`UPDATE users SET role = 'admin' WHERE id = ?`, [ADMIN_ID])

		for (const statement of scripts.flatMap((script) => script.setup ?? [])) {
			sqlite.run(statement)
		}

		sqlite.run('PRAGMA wal_checkpoint(TRUNCATE)')
	} finally {
		sqlite.close()
	}
}

async function mint(seed: string): Promise<Credentials> {
	const out = join(seed, 'credentials.json')

	const child = spawn(['bun', join(BENCH_DIR, 'contract/lib/mint.ts'), out], {
		cwd: APP_DIR,
		env: { ...appEnv(seed) },
		stdout: 'inherit',
		stderr: 'inherit',
	})

	if ((await child.exited) !== 0) {
		throw new Error('Minting the credentials failed')
	}

	return readOwnJson<Credentials>(out)
}

/** Seeds, applies the scripts' setup, mints the credentials, and copies the result for each stack. */
export async function prepare(profile: Profile, scripts: Script[]): Promise<Prepared> {
	const seed = await prepareDataDir(`contract-${profile}`)
	const database = join(seed, 'sousvide.db')

	applySetup(database, scripts)

	const credentials = await mint(seed)
	const checkpoint = new Database(database)

	checkpoint.run('PRAGMA wal_checkpoint(TRUNCATE)')
	checkpoint.close()

	const dirs = { ts: join(seed, 'ts'), engine: join(seed, 'engine') }

	await Promise.all(
		Object.values(dirs).map(
			async (dir) => $`mkdir -p ${dir} && cp ${database} ${join(dir, 'sousvide.db')}`,
		),
	)

	return { dirs, credentials }
}
