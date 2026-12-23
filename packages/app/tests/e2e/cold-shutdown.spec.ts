import { file, serve, spawn } from 'bun'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { expect, test } from '@playwright/test'

test.describe('cold Bonjour shutdown', () => {
	test('rejects health requests during cold Bonjour shutdown before opening SQLite', async () => {
		const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
		const { port } = reservation

		await reservation.stop()

		const dir = await mkdtemp(join(tmpdir(), 'sousvide-cold-shutdown-'))
		const database = join(dir, 'cold.db')
		const ready = Promise.withResolvers<true>()
		const draining = Promise.withResolvers<true>()

		const child = spawn(
			[execPath, '--preload', './tests/e2e/setup/cold-shutdown.ts', './src/start.ts'],
			{
				env: {
					SOUSVIDE_HOST: '127.0.0.1',
					SOUSVIDE_PORT: `${port}`,
					SOUSVIDE_DATABASE_PATH: database,
					SOUSVIDE_ENABLE_BONJOUR: 'on',
					SOUSVIDE_PUBLIC_ORIGIN: 'http://sousvide.test',
				},
				ipc(message) {
					if (message === 'ready') {
						ready.resolve(true)
					}

					if (message === 'draining') {
						draining.resolve(true)
					}
				},
			},
		)

		try {
			await Promise.race([ready.promise, child.exited])
			expect(child.exitCode).toBeNull()
			expect(await file(database).exists()).toBe(false)
			child.kill('SIGTERM')
			await Promise.race([draining.promise, child.exited])
			// A process that a signal killed has no exit code either.
			expect(child.signalCode).toBeNull()
			expect(child.exitCode).toBeNull()

			const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
				signal: AbortSignal.timeout(3000),
			})

			expect(response.status).toBe(503)
			expect(response.headers.get('retry-after')).toBe('5')
			expect(await response.text()).toBe('degraded\n')
			expect(await file(database).exists()).toBe(false)

			child.send('finish')
			expect(await child.exited).toBe(0)
		} finally {
			child.kill('SIGKILL')
			await child.exited
			await rm(dir, { recursive: true, force: true })
		}
	})
})
