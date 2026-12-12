import { argv, env, spawnSync } from 'bun'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test'

type WebServer = Extract<NonNullable<PlaywrightTestConfig['webServer']>, readonly unknown[]>[number]

// Workers inherit this path instead of creating a different database on config reload.
if (env.E2E_DATABASE_PATH === undefined || env.E2E_DATABASE_PATH === '') {
	const result = spawnSync(['mktemp', '-d', join(tmpdir(), 'sousvide-e2e-XXXXXX')])

	if (result.exitCode !== 0) {
		throw new Error(new TextDecoder().decode(result.stderr))
	}

	env.E2E_DATABASE_PATH = join(new TextDecoder().decode(result.stdout).trim(), 'test.db')
}

// A second instance for the cases that need other settings: private access with SOUSVIDE_PUBLIC_DOCS=true.
env.E2E_DOCS_DATABASE_PATH ??= join(dirname(env.E2E_DATABASE_PATH), 'docs.db')

const port = env.E2E_PORT ?? '4400'

const docsPort = env.E2E_DOCS_PORT ?? '4401'

// The nightly playback run (`--grep @youtube`) doesn't touch the docs, so it skips their server.
const nightly = argv.some(
	(argument, index) =>
		argument === '--grep=@youtube' || (argument === '--grep' && argv[index + 1] === '@youtube'),
)

const baseURL = `http://127.0.0.1:${port}`

/*
 * E2E_ENGINE runs both servers behind sousvide-engine (engine/README.md): `1` for the debug build in
 * engine/target, or the path of a binary. The engine listens on the test ports and runs Bun on the
 * E2E_WEB_PORT and E2E_DOCS_WEB_PORT loopback ports.
 */
const engine =
	env.E2E_ENGINE === undefined || env.E2E_ENGINE === ''
		? undefined
		: resolve(env.E2E_ENGINE === '1' ? '../../engine/target/debug/sousvide-engine' : env.E2E_ENGINE)

/** The command that serves the app, after resetting its database. */
function serverCommand(): string {
	return `bun ./tests/e2e/setup/global-setup.ts && ${engine === undefined ? 'bun ./src/start.ts' : `'${engine}'`}`
}

/** The loopback port Bun gets behind the engine. */
function engineEnv(webPort: string): Record<string, string> {
	return engine === undefined ? {} : { SOUSVIDE_WEB_PORT: webPort }
}

/**
 * Stop the engine with SIGTERM so it drains and stops Bun in order. Playwright's default SIGKILL
 * would leave Bun to notice the orphaning on its own.
 */
function engineShutdown(): Pick<WebServer, 'gracefulShutdown'> {
	return engine === undefined ? {} : { gracefulShutdown: { signal: 'SIGTERM', timeout: 20_000 } }
}

env.E2E_DOCS_URL = `http://127.0.0.1:${docsPort}`

const docsServer: WebServer = {
	command: serverCommand(),
	url: `${env.E2E_DOCS_URL}/signin`,
	reuseExistingServer: false,
	stdout: 'pipe',
	stderr: 'pipe',
	timeout: 30_000,
	...engineShutdown(),
	env: {
		SOUSVIDE_HOST: '127.0.0.1',
		SOUSVIDE_PORT: docsPort,
		SOUSVIDE_DATABASE_PATH: env.E2E_DOCS_DATABASE_PATH,
		E2E_DATABASE_PATH: env.E2E_DOCS_DATABASE_PATH,
		SOUSVIDE_ACCESS: 'private',
		SOUSVIDE_REGISTRATION: 'closed',
		SOUSVIDE_PUBLIC_DOCS: 'true',
		...engineEnv(env.E2E_DOCS_WEB_PORT ?? '4411'),
	},
}

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false,
	workers: 1,
	timeout: 90_000,
	expect: { timeout: 15_000 },
	reporter: [['list'], ['html', { open: 'never' }]],
	globalSetup: './tests/e2e/setup/seed-admin.ts',
	globalTeardown: './tests/e2e/setup/global-teardown.ts',
	use: {
		baseURL,
		trace: 'retain-on-failure',
		...devices['Desktop Chrome'],
		launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
	},
	webServer: [
		{
			// Playwright starts webServer before its globalSetup hook. Reset the DB here, before Bun opens it.
			command: serverCommand(),
			url: `${baseURL}/signin`,
			reuseExistingServer: false,
			stdout: 'pipe',
			stderr: 'pipe',
			timeout: 30_000,
			...engineShutdown(),
			env: {
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: port,
				SOUSVIDE_DATABASE_PATH: env.E2E_DATABASE_PATH,
				SOUSVIDE_ACCESS: 'public',
				SOUSVIDE_REGISTRATION: 'open',
				// Registration is limited to three per address; a spec that needs one more sends its own address.
				SOUSVIDE_TRUST_PROXY: '127.0.0.1',
				...engineEnv(env.E2E_WEB_PORT ?? '4410'),
			},
		},
		...(nightly ? [] : [docsServer]),
	],
})
