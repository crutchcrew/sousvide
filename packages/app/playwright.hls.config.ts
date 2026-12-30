import { env } from 'bun'

import { defineConfig, devices } from '@playwright/test'

/*
 * HLS playback in WebKit, Chromium and Firefox against synthetic streams. Apart from the main suite: it
 * needs Playwright's WebKit and Firefox, no app build, and a system that decodes H.264 and AAC (macOS).
 */
const port = env.E2E_HLS_PORT ?? '4403'

const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
	testDir: './tests/e2e-hls',
	outputDir: './test-results/hls',
	workers: 1,
	timeout: 60_000,
	expect: { timeout: 15_000 },
	reporter: 'list',
	use: { baseURL, trace: 'retain-on-failure' },
	projects: [
		{ name: 'webkit', use: devices['Desktop Safari'] },
		{ name: 'chromium', use: devices['Desktop Chrome'] },
		{ name: 'firefox', use: devices['Desktop Firefox'] },
	],
	webServer: {
		command: 'bun ./tests/e2e-hls/serve.ts',
		url: baseURL,
		reuseExistingServer: false,
		stderr: 'pipe',
		timeout: 30_000,
		env: { E2E_HLS_PORT: port },
	},
})
