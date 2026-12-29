import { argv, env, spawnSync } from 'bun'
import { availableParallelism, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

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

// A second instance for the cases that need other settings: private access with SOUSVIDE_PUBLIC_DOCS=true, and DeArrow off.
env.E2E_DOCS_DATABASE_PATH ??= join(dirname(env.E2E_DATABASE_PATH), 'docs.db')

const port = env.E2E_PORT ?? '4400'

const docsPort = env.E2E_DOCS_PORT ?? '4401'

env.E2E_WEBSITE_PORT ??= '4402'

env.E2E_DEARROW_PORT ??= '4403'

// The nightly playback run (`--grep @youtube`) doesn't touch the docs or the website, so it skips their servers.
const nightly = argv.some(
	(argument, index) =>
		argument === '--grep=@youtube' || (argument === '--grep' && argv[index + 1] === '@youtube'),
)

// Global setup seeds an account on the docs instance only when it runs.
env.E2E_DOCS_SERVER = nightly ? 'off' : 'on'

const baseURL = `http://127.0.0.1:${port}`

env.E2E_DOCS_URL = `http://127.0.0.1:${docsPort}`

env.E2E_WEBSITE_URL = `http://127.0.0.1:${env.E2E_WEBSITE_PORT}`

const docsServer: WebServer = {
	command: 'bun ./tests/e2e/setup/global-setup.ts && bun ./src/start.ts',
	url: `${env.E2E_DOCS_URL}/signin`,
	reuseExistingServer: false,
	stdout: 'pipe',
	stderr: 'pipe',
	timeout: 30_000,
	env: {
		SOUSVIDE_HOST: '127.0.0.1',
		SOUSVIDE_PORT: docsPort,
		SOUSVIDE_DATABASE_PATH: env.E2E_DOCS_DATABASE_PATH,
		E2E_DATABASE_PATH: env.E2E_DOCS_DATABASE_PATH,
		SOUSVIDE_ACCESS: 'private',
		SOUSVIDE_REGISTRATION: 'closed',
		SOUSVIDE_PUBLIC_DOCS: 'true',
		SOUSVIDE_DEARROW_URL: '',
	},
}

// The built public website, for what only it serves: the 404 page GitHub Pages answers missing paths with.
const websiteServer: WebServer = {
	command: 'bun ./tests/e2e/setup/serve-website.ts',
	url: `${env.E2E_WEBSITE_URL}/404.html`,
	reuseExistingServer: false,
	stdout: 'pipe',
	stderr: 'pipe',
	timeout: 30_000,
}

// Stands in for DeArrow, so no run asks the real one and the voted title never changes.
const dearrowServer: WebServer = {
	command: 'bun ./tests/e2e/setup/serve-dearrow.ts',
	url: `http://127.0.0.1:${env.E2E_DEARROW_PORT}/health`,
	reuseExistingServer: false,
	stdout: 'pipe',
	stderr: 'pipe',
	timeout: 30_000,
}

const halfCores = Math.floor(availableParallelism() / 2)

const workers = env.CI === undefined ? Math.min(4, Math.max(2, halfCores)) : 2

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false,
	// Specs are isolated per user/IP and share SQLite in WAL mode; two workers per CI shard avoid
	// saturating a 4-vCPU runner alongside the three webServers while keeping local runs fast.
	// The nightly playback run measures the time to the first frame, so its specs run one at a time.
	workers: nightly ? 1 : workers,
	timeout: 90_000,
	expect: { timeout: 15_000 },
	reporter: [['list'], ['html', { open: 'never' }]],
	globalSetup: './tests/e2e/setup/seed-admin.ts',
	globalTeardown: './tests/e2e/setup/global-teardown.ts',
	use: {
		baseURL,
		trace: 'retain-on-failure',
		...devices['Desktop Chrome'],
		// The specs find elements by their English text, whatever language the machine is set to
		locale: 'en-US',
		launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
	},
	webServer: [
		dearrowServer,
		{
			// Playwright starts webServer before its globalSetup hook. Reset the DB here, before Bun opens it.
			command: 'bun ./tests/e2e/setup/global-setup.ts && bun ./src/start.ts',
			url: `${baseURL}/signin`,
			reuseExistingServer: false,
			stdout: 'pipe',
			stderr: 'pipe',
			timeout: 30_000,
			env: {
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: port,
				SOUSVIDE_DATABASE_PATH: env.E2E_DATABASE_PATH,
				SOUSVIDE_ACCESS: 'public',
				SOUSVIDE_REGISTRATION: 'open',
				SOUSVIDE_DEARROW_URL: `http://127.0.0.1:${env.E2E_DEARROW_PORT}`,
				// Registration is limited to three per address; a spec that needs one more sends its own address.
				SOUSVIDE_TRUST_PROXY: '127.0.0.1',
				// Offers the unfinished catalogs, for i18n.spec.ts and docs.spec.ts, and the generated test languages, for pseudo-locale.spec.ts
				E2E_LOCALES: 'ar,de,en-XA,en-XB',
			},
		},
		...(nightly ? [] : [docsServer, websiteServer]),
	],
})
