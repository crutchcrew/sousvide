/* A run of two tests for youtube-access.spec.ts, one of which passes only when it is retried. */
import { defineConfig } from '@playwright/test'

export default defineConfig({
	testMatch: 'flaky.ts',
	reporter: [['../youtube-reporter.ts']],
	projects: [{ name: 'youtube' }],
})
