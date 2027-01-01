import { test as base } from '@playwright/test'

import { playBlack } from './black-stream'
import { ownAddress } from './helpers'
import { startOfflineInstance } from './private-session'

/**
 * `test` with its page on an instance that has no way out to YouTube: every video has details, a
 * channel and a black stream that plays, and a request to anywhere else fails.
 */
export const test = base.extend<object, { offlineURL: string }>({
	offlineURL: [
		// oxlint-disable-next-line eslint/no-empty-pattern -- Playwright requires a destructured first argument
		async ({}, use) => {
			const instance = await startOfflineInstance('./tests/e2e/setup/youtube-access-youtube.ts')

			await use(instance.baseURL)
			await instance.stop()
		},
		{ scope: 'worker' },
	],
	baseURL: async ({ offlineURL }, use) => use(offlineURL),
	context: async ({ context, offlineURL }, use) => {
		// The server would ask YouTube for these itself, past the preload.
		await context.route(/\/(?:img|vi|ggpht)\//u, async (route) => route.abort())
		await context.route(/^(?!http:\/\/127\.0\.0\.1:)/u, async (route) => route.abort())
		await playBlack(context, offlineURL)
		await use(context)
	},
	page: async ({ page }, use) => {
		await ownAddress(page)
		await use(page)
	},
})
