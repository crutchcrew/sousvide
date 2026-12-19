import { spawn } from 'bun'
import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { env, execPath } from 'node:process'

describe('middleware during early shutdown', () => {
	it('refuses new requests once shutdown was requested, in a process with its own database', async () => {
		// The real middleware opens the configured database when it is imported, and a run reads its
		// config once. A child process is the only way to give the tests an in-memory database
		// whatever other files of the run have loaded, without closing the run's shared one.
		const child = spawn(
			[execPath, 'test', './src/middleware.shutdown.fixture.ts', '--timeout', '20000'],
			{
				cwd: join(import.meta.dir, '..'),
				env: { ...env, SOUSVIDE_DATABASE_PATH: ':memory:' },
				stdout: 'pipe',
				stderr: 'pipe',
			},
		)

		const [output, errors, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		])

		expect({ code, report: `${output}${errors}`.includes(' 3 pass') }).toEqual({
			code: 0,
			report: true,
		})
	}, 60_000)
})
