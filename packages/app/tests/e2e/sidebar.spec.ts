import { expect, test } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

test.describe('sidebar drawer on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 } })

	// Registration is limited to three per address, so each test registers from its own one.
	test.beforeEach(async ({ page }) => {
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('Search closes the open drawer and takes focus, while the rest of the page stays behind the drawer', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		// Home has its own search field in the page; the header's toggle shows everywhere else.
		await page.goto('/feed/history')

		const drawer = page.locator('#app-sidebar')
		const menu = page.getByRole('button', { name: 'Menu', exact: true })
		const field = page.locator('#header-search [data-slot="search:input"]')
		await menu.click()
		await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')

		// The trap still covers everything but Menu and Search: the page, the logo and the account menu are inert.
		await expect(page.locator('main')).toHaveAttribute('inert', '')
		await expect(page.locator('header a[aria-label="Home"]')).toHaveAttribute('inert', '')
		await expect(page.locator('[inert] [aria-label="Account menu"]')).toHaveCount(1)

		// Tab goes round the drawer's own links and never out to the spared search.
		for (let presses = 0; presses < 9; presses += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- keyboard steps happen one after another
			await page.keyboard.press('Tab')
			// oxlint-disable-next-line eslint/no-await-in-loop -- keyboard steps happen one after another
			await expect(drawer.locator(':focus')).toHaveCount(1)
		}

		// On a phone the search is folded into a toggle beside the avatar.
		await page.getByRole('button', { name: 'Search', exact: true }).click()
		await expect(drawer).not.toHaveAttribute('data-sidebar-open')
		await expect(field).toBeFocused()

		// From xs up the field itself is in the header.
		await page.keyboard.press('Escape')
		await page.setViewportSize({ width: 768, height: 1024 })
		await menu.click()
		await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')
		await field.click()
		await expect(drawer).not.toHaveAttribute('data-sidebar-open')
		await expect(field).toBeFocused()
	})
})
