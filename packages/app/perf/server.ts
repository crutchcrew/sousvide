import { $, env, file, serve, sleep, spawn } from 'bun'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'

async function signInPerfUser(baseURL: string): Promise<string> {
	// The first seeded user owns seededUserId, its subscriptions and history.
	const response = await fetch(`${baseURL}/signin`, {
		method: 'POST',
		headers: { Origin: baseURL },
		body: new URLSearchParams({ username: 'perf_user_0', password: 'perf-password-123' }),
		redirect: 'manual',
		signal: AbortSignal.timeout(10_000),
	})

	const cookie = response.headers
		.getSetCookie()
		.map((value) => value.split(';')[0])
		.join('; ')

	invariant(
		response.status === 303 && response.headers.get('location') === '/' && cookie !== '',
		'Performance sign-in failed',
	)
	await response.arrayBuffer()

	return cookie
}

/**
 * An isolated built server and authenticated seed user, shared by both performance checks.
 * `preload`: modules the server loads first (`bun --preload`), such as the YouTube fixtures.
 */
// oxlint-disable-next-line eslint/max-statements, typescript/explicit-module-boundary-types
export async function withPerfServer(
	run: (baseURL: string, cookie: string) => Promise<void>,
	{ preload = [] }: { preload?: readonly string[] } = {},
) {
	const cwd = new URL('../', import.meta.url).pathname

	if (!(await file(join(cwd, 'dist/server/entry.mjs')).exists())) {
		throw new Error('Build first: bun run build')
	}

	const dir = join(tmpdir(), `sousvide-perf-${crypto.randomUUID()}`)
	await $`mkdir -p ${dir}`
	const databasePath = join(dir, 'perf.db')
	let server: ReturnType<typeof spawn> | undefined
	const serverOutput: string[] = []

	// oxlint-disable-next-line eslint/func-style
	const capture = async (stream: ReadableStream<Uint8Array>) => {
		const decoder = new TextDecoder()

		for await (const chunk of stream) {
			serverOutput.push(decoder.decode(chunk, { stream: true }))
		}

		serverOutput.push(decoder.decode())
	}

	// oxlint-disable-next-line eslint/func-style
	const interrupted = () => server?.kill('SIGTERM')
	// oxlint-disable-next-line eslint/no-undef
	process.on('SIGINT', interrupted)
	// oxlint-disable-next-line eslint/no-undef
	process.on('SIGTERM', interrupted)

	try {
		const seed = spawn(['bun', 'perf/seed.ts', databasePath], {
			cwd,
			stdout: 'inherit',
			stderr: 'inherit',
		})

		if (await seed.exited) {
			throw new Error('Performance seed failed')
		}

		// Ask the OS for a free port. Binding failures propagate with the original sandbox error.
		const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
		// oxlint-disable-next-line typescript/no-non-null-assertion
		const port = reservation.port!
		await reservation.stop(true)
		const baseURL = `http://127.0.0.1:${port}`
		server = spawn(['bun', ...preload.flatMap((path) => ['--preload', path]), './src/start.ts'], {
			cwd,
			env: {
				// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
				...(env as Record<string, string | undefined>),
				SOUSVIDE_DATABASE_PATH: databasePath,
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: `${port}`,
				SOUSVIDE_ACCESS: 'public',
				SOUSVIDE_ENABLE_INVIDIOUS_API: 'on',
				SOUSVIDE_REGISTRATION: 'open',
			},
			stdout: 'pipe',
			stderr: 'pipe',
		})
		// oxlint-disable-next-line eslint/no-void, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		void capture(server.stdout as ReadableStream<Uint8Array>)
		// oxlint-disable-next-line eslint/no-void, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		void capture(server.stderr as ReadableStream<Uint8Array>)
		let ready = false

		for (let attempt = 0; attempt < 100; attempt += 1) {
			if (server.exitCode !== null) {
				throw new Error('Performance server exited before becoming ready')
			}

			try {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await fetch(`${baseURL}/signin`, { signal: AbortSignal.timeout(1000) })
				// oxlint-disable-next-line eslint/no-await-in-loop
				await response.arrayBuffer()

				if (response.ok) {
					ready = true
					break
				}
			} catch {
				/* Wait for the standalone server to bind. */
			}

			// oxlint-disable-next-line eslint/no-await-in-loop
			await sleep(100)
		}

		if (!ready) {
			throw new Error('Performance server did not become ready within 10 seconds')
		}

		await run(baseURL, await signInPerfUser(baseURL))
	} catch (error) {
		if (serverOutput.length > 0) {
			invariant.error(serverOutput.join(''))
		}

		throw error
	} finally {
		if (server?.exitCode === null) {
			server.kill('SIGTERM')
			const timeout = setTimeout(() => server?.kill('SIGKILL'), 5000)
			await server.exited
			clearTimeout(timeout)
		}

		// oxlint-disable-next-line eslint/no-undef
		process.off('SIGINT', interrupted)
		// oxlint-disable-next-line eslint/no-undef
		process.off('SIGTERM', interrupted)
		await $`rm -rf ${dir}`
	}
}
