import { expect, test } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register, subscribeTo } from './setup/helpers'
import { installAsApp, pull } from './setup/pull-to-refresh'

test.describe('pull to refresh on the home page', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

	// Registration is limited to three per address, so each test registers from its own one.
	test.beforeEach(async ({ page }) => {
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('a pull whose feed cannot be loaded ends in an error with a retry, not in a skeleton', async ({
		page,
	}) => {
		const testUser = credentialsFactory.build()
		await register(page, testUser)
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		subscribeTo(testUser.username, 'UCPullFeedFailureTestXYZ')

		let failing = false
		await installAsApp(page)
		await page.route('**/partials/home-feed', async (route) => {
			await (failing ? route.fulfill({ status: 500, body: 'unavailable' }) : route.continue())
		})
		const client = await page.context().newCDPSession(page)

		await page.goto('/')
		await expect(page.getByRole('heading', { name: 'Nothing new to recommend' })).toBeVisible()

		// The refresh swaps in a Home page with a skeleton, and then its feed request fails.
		failing = true
		await pull(client, { x: 195, y: 200 }, 200)
		await expect(page.getByRole('heading', { name: "Couldn't load your feed" })).toBeVisible()
		await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
		await expect(page.locator('[data-home-feed] [data-slot="skeleton"]')).toHaveCount(0)

		failing = false
		await page.getByRole('button', { name: 'Try again' }).click()
		await expect(page.getByRole('heading', { name: 'Nothing new to recommend' })).toBeVisible()
	})
})
