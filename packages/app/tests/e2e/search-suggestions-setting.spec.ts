import { expect, test, type Locator, type Page } from '@playwright/test'

import { register } from './setup/helpers'
import { expectAsked, openField, options, stubServer } from './setup/search-suggestions'

/** The setting's script. A failed load is retried with a query. */
const SCRIPT = /\/_astro\/search-suggestions-setting\.[^/]*\.js/u

/** Registers an account and opens its setting. Registration is limited to three per address, so each test has its own. */
async function openAccountSetting(page: Page, address: string): Promise<Locator> {
	await page.setExtraHTTPHeaders({ 'x-forwarded-for': address })
	await register(page)
	await page.goto('/account/recommendations')

	const setting = page.getByRole('checkbox', { name: 'Search suggestions' })
	await expect(page.locator('astro-island', { has: setting })).not.toHaveAttribute('ssr')

	return setting
}

test.describe('search suggestions setting', () => {
	test('can be turned off by a visitor, in their browser', async ({ page }) => {
		const asked = await stubServer(page)
		await openField(page)

		const setting = page.getByRole('checkbox', { name: 'Search suggestions' })
		await expect(page.locator('astro-island', { has: setting })).not.toHaveAttribute('ssr')
		await setting.uncheck()

		const field = page.getByRole('searchbox', { name: 'Search' })
		await field.fill('cats')
		await page.reload()
		await expect(setting).not.toBeChecked()
		await field.fill('dogs')
		await expect(page.locator('astro-island', { has: setting })).not.toHaveAttribute('ssr')
		await setting.check()
		await page.getByRole('combobox', { name: 'Search' }).fill('birds')
		await expect(options(page)).toHaveCount(3)
		expect(asked).toEqual(['birds'])

		// Turning them on here doesn't outlive turning them off elsewhere, which the cookie tells.
		const off = { name: 'sousvide:search-suggestions', value: 'off', url: page.url() }
		await page.context().addCookies([off])
		await page.getByRole('link', { name: 'Sign In', exact: true }).click()
		await expect(page).toHaveURL(/\/signin$/u)
		await expect(page.getByRole('searchbox', { name: 'Search' })).toBeVisible()
	})

	test('can be changed only once its script is there', async ({ page }) => {
		const arrival = Promise.withResolvers<undefined>()

		await page.route(SCRIPT, async (route) => {
			await arrival.promise
			await route.continue()
		})

		const asked = await stubServer(page)
		// Some browsers hold the load event for the script too.
		await page.goto('/', { waitUntil: 'domcontentloaded' })

		const setting = page.getByRole('checkbox', { name: 'Search suggestions' })
		await expect(setting).toBeDisabled()
		// A real click on the row: a choice made now would be lost, so it has to leave the box as it is.
		await page.getByText('Search suggestions', { exact: true }).click({ force: true })
		await expect(setting).toBeChecked()

		arrival.resolve()
		await expect(setting).toBeEnabled()
		await expect(setting).toBeChecked()
		await setting.uncheck()
		await page.reload()
		await expect(setting).toBeEnabled()
		await expect(setting).not.toBeChecked()
		await page.getByRole('searchbox', { name: 'Search' }).fill('cats')
		await expectAsked(page, asked, [])
	})

	test('can be turned off on the account', async ({ page }) => {
		const setting = await openAccountSetting(page, '10.189.0.1')
		const asked = await stubServer(page)

		await setting.uncheck()
		await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()

		// The account decides, not what this browser remembers.
		await page.context().clearCookies({ name: 'sousvide:search-suggestions' })
		await page.reload()
		await expect(setting).not.toBeChecked()
		await page.getByRole('searchbox', { name: 'Search' }).fill('cats')
		await expectAsked(page, asked, [])
	})

	test('stay off on pages rendered before the choice was saved', async ({ page }) => {
		const setting = await openAccountSetting(page, '10.189.0.2')
		const asked = await stubServer(page)
		const saving = Promise.withResolvers<undefined>()
		const arrival = Promise.withResolvers<undefined>()
		const stale = await page.request.get('/account/recommendations')
		expect(await stale.text()).toContain('data-search-suggestions')

		await page.route('**/api/account/preferences', async (route) => {
			await saving.promise
			await route.continue()
		})
		await page.route('**/account/recommendations', async (route) => {
			await arrival.promise
			await route.fulfill({ response: stale })
		})

		const saved = page.waitForResponse('**/api/account/preferences')
		await setting.uncheck()

		// One page arrives while the choice is being saved.
		await page.getByRole('link', { name: 'Appearance', exact: true }).click()
		await expect(page.getByRole('heading', { name: 'Theme' })).toBeVisible()
		await page.getByRole('searchbox', { name: 'Search' }).fill('cats')
		await expectAsked(page, asked, [])

		// The next one was rendered before that too, but arrives after it.
		await page.getByRole('link', { name: 'Recommendations', exact: true }).click()
		saving.resolve()

		const response = await saved
		expect(response.status()).toBe(200)
		arrival.resolve()
		await expect(page.getByRole('heading', { name: 'Show in recommendations' })).toBeVisible()
		await expect(setting).not.toBeChecked()
		await page.getByRole('searchbox', { name: 'Search' }).fill('dogs')
		await expectAsked(page, asked, [])
	})

	test('is followed by the other open tabs', async ({ page, context }) => {
		const other = await context.newPage()
		const asked = await stubServer(other)
		await openField(other)
		await openField(page)

		const setting = page.getByRole('checkbox', { name: 'Search suggestions' })
		const otherSetting = other.getByRole('checkbox', { name: 'Search suggestions' })
		await expect(page.locator('astro-island', { has: setting })).not.toHaveAttribute('ssr')
		await expect(other.locator('astro-island', { has: otherSetting })).not.toHaveAttribute('ssr')

		await setting.uncheck()
		await expect(otherSetting).not.toBeChecked()
		await other.getByRole('searchbox', { name: 'Search' }).fill('cats')
		await expectAsked(other, asked, [])

		await setting.check()
		await expect(otherSetting).toBeChecked()
		await other.getByRole('combobox', { name: 'Search' }).fill('birds')
		await expect(options(other)).toHaveCount(3)
	})
})
