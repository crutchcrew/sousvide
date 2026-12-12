/* Starting and stopping the mock upstream and the stack under test, and signing in. */
import { file, serve, sleep, spawn, type Subprocess } from 'bun'
import { closeSync, openSync } from 'node:fs'
import { join } from 'node:path'

import {
	APP_DIR,
	appEnv,
	BASE_URL,
	BENCH_DIR,
	ENGINE_BIN,
	engineLaunch,
	type Launch,
	PERF_USER,
	PORTS,
	tsLaunch,
} from './env'

export type StackName = 'ts' | 'engine'

export function isStackName(value: string): value is StackName {
	return value === 'ts' || value === 'engine'
}

async function portFree(port: number): Promise<boolean> {
	try {
		const probe = serve({ hostname: '127.0.0.1', port, fetch: () => new Response() })
		await probe.stop(true)

		return true
	} catch {
		return false
	}
}

/** Fails with what to do, before anything starts. Nothing is built implicitly. */
export async function preflight(stack: StackName): Promise<void> {
	if (!(await file(join(APP_DIR, 'dist/server/entry.mjs')).exists())) {
		throw new Error('The app is not built. Run `bun run build:app` at the repository root first.')
	}

	if (stack === 'engine' && !(await file(ENGINE_BIN).exists())) {
		throw new Error(
			`No engine binary at ${ENGINE_BIN}. Build it first: \`cd engine && cargo build --release -j4\`.`,
		)
	}

	const ports = Object.values(PORTS)
	const free = await Promise.all(ports.map(async (port) => portFree(port)))
	const busy = ports.filter((_, index) => free[index] !== true)

	if (busy.length > 0) {
		throw new Error(`Port ${busy.join(', ')} in use; the harness needs ${ports.join(', ')}.`)
	}
}

export interface Running {
	process: Subprocess
	/** Everything it wrote to stdout and stderr goes here. */
	log: string
	stop: () => Promise<void>
}

async function stopProcess(child: Subprocess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) {
		return
	}

	child.kill('SIGTERM')

	const timeout = setTimeout(() => {
		child.kill('SIGKILL')
	}, 15_000)

	await child.exited
	clearTimeout(timeout)
}

function start(launch: Launch, log: string): Running {
	// One descriptor for both streams, so their lines interleave instead of overwriting each other.
	const fd = openSync(log, 'a')

	const child = spawn(launch.cmd, {
		cwd: launch.cwd,
		env: { ...launch.env },
		stdout: fd,
		stderr: fd,
	})

	closeSync(fd)

	return {
		process: child,
		log,
		stop: async () => {
			await stopProcess(child)
		},
	}
}

async function waitFor(
	running: Running,
	what: string,
	ready: () => Promise<boolean>,
): Promise<void> {
	for (let attempt = 0; attempt < 600; attempt += 1) {
		if (running.process.exitCode !== null) {
			throw new Error(
				`${what} exited with ${running.process.exitCode} before it was ready; see ${running.log}`,
			)
		}

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Polling until ready
			if (await ready()) {
				return
			}
		} catch {
			// Not listening yet.
		}

		// oxlint-disable-next-line eslint/no-await-in-loop -- As above
		await sleep(100)
	}

	throw new Error(`${what} was not ready within 60 seconds; see ${running.log}`)
}

async function answers(url: string): Promise<boolean> {
	const response = await fetch(url, { signal: AbortSignal.timeout(2000) })
	await response.arrayBuffer()

	return response.ok
}

export async function startMock(dataDir: string, mediaBytes: number): Promise<Running> {
	const running = start(
		{
			cmd: [
				'bun',
				join(BENCH_DIR, 'lib/mock-upstream.ts'),
				'--port',
				String(PORTS.mock),
				'--media-mib',
				String(mediaBytes / 1024 / 1024),
			],
			cwd: BENCH_DIR,
			env: { ...appEnv(dataDir) },
		},
		join(dataDir, 'mock.log'),
	)

	await waitFor(running, 'The mock upstream', async () => {
		const ok = await answers(`http://127.0.0.1:${PORTS.mock}/__mock`)

		return ok
	})

	return running
}

export async function startStack(stack: StackName, dataDir: string): Promise<Running> {
	const launch = stack === 'ts' ? tsLaunch(dataDir) : engineLaunch(dataDir)
	const running = start(launch, join(dataDir, `${stack}.log`))

	await waitFor(running, `The ${stack} stack`, async () => {
		const ok = await answers(`${BASE_URL}/signin`)

		return ok
	})

	return running
}

/** Signs the first seeded user in through the real form, as perf/server.ts does: a 303 to `/`. */
export async function signIn(): Promise<string> {
	const response = await fetch(`${BASE_URL}/signin`, {
		method: 'POST',
		headers: { Origin: BASE_URL },
		body: new URLSearchParams({ username: PERF_USER.username, password: PERF_USER.password }),
		redirect: 'manual',
		signal: AbortSignal.timeout(10_000),
	})

	await response.arrayBuffer()

	const location = response.headers.get('location') ?? '(none)'

	const cookie = response.headers
		.getSetCookie()
		.map((value) => value.split(';')[0])
		.join('; ')

	if (response.status !== 303 || location !== '/' || cookie === '') {
		throw new Error(
			`Sign-in failed: HTTP ${response.status}, Location ${location}. Is the seeded user onboarded?`,
		)
	}

	return cookie
}
