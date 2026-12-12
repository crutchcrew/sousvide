import { env, spawn, spawnSync } from 'bun'
import { join } from 'node:path'
import process from 'node:process'

/*
 * Playwright runs the global teardown before it stops the web servers, so deleting the databases here
 * pulled them from under servers still running: behind the engine, which drains for seconds before it
 * stops Bun, SQLite logged SQLITE_IOERR_VNODE. A detached helper deletes them once this runner and
 * every process that has them open are gone.
 */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export default function teardown() {
	const paths = [env.E2E_DATABASE_PATH, env.E2E_DOCS_DATABASE_PATH].filter(
		(path): path is string => path !== undefined && path !== '',
	)

	if (paths.length === 0) {
		return
	}

	// The servers holding the files (best effort: without lsof the helper waits for the runner only)
	const lsof = spawnSync(['lsof', '-t', ...paths], { stderr: 'ignore' })
	const holders = lsof.success ? lsof.stdout.toString().split('\n').filter(Boolean) : []

	spawn(
		[
			'bun',
			join(import.meta.dir, 'remove-databases.ts'),
			[String(process.pid), ...holders].join(','),
			...paths,
		],
		{ detached: true, stdio: ['ignore', 'ignore', 'ignore'] },
	).unref()
}
