import { expect, type Page, test } from '@playwright/test'

import { openSidebar, ownAddress, signUp, subscribeTo } from './setup/helpers'

/*
 * Withholds every astro:page-load until released one at a time, as a slow window load event does (the
 * router fires it from load). It stops the event in its capture phase on the document, so no page-load
 * listener sees it. Counts what it held on <html>; an `e2e:release-page-load` event lets one through.
 */
async function holdPageLoad(page: Page): Promise<void> {
	await page.addInitScript(() => {
		let releasing = false

		document.addEventListener(
			'astro:page-load',
			(event) => {
				if (releasing) {
					return
				}

				event.stopImmediatePropagation()
				document.documentElement.dataset.heldPageLoads = `${Number(document.documentElement.dataset.heldPageLoads ?? '0') + 1}`
			},
			{ capture: true },
		)

		document.addEventListener('e2e:release-page-load', () => {
			releasing = true
			document.dispatchEvent(new Event('astro:page-load'))
			releasing = false
		})
	})
}

async function releasePageLoad(page: Page): Promise<void> {
	await page.evaluate(() => document.dispatchEvent(new Event('e2e:release-page-load')))
}

test.describe('sidebar', () => {
	// Registration is limited to three per address, so each test registers from its own one.
	test.beforeEach(async ({ page }) => {
		await ownAddress(page)
	})

	test('client navigation keeps the complete sidebar without fetching its islands again', async ({
		page,
	}) => {
		const user = await signUp(page)
		subscribeTo(user.username, 'UCSidebarPreloadsTest0001')
		await page.goto('/feed/history')
		await openSidebar(page)

		const header = page.locator('header[data-slot="header"]')
		const subscriptions = header.getByRole('list', { name: 'Subscribed channels' })
		await expect(subscriptions.getByRole('link', { name: 'Feed failure test' })).toBeVisible()
		await expect(header.locator('[data-live-count]')).toHaveCount(1)
		await header.evaluate((element) => {
			element.dataset.e2ePersisted = ''
			document.addEventListener(
				'astro:page-load',
				() => {
					document.documentElement.dataset.e2eNavigated = ''
				},
				{ once: true },
			)
		})

		const islandRequests: string[] = []
		page.on('request', (request) => {
			if (
				/^\/_server-islands\/(?:SidebarLiveCount|SidebarSubscriptions)\/?$/u.test(
					new URL(request.url()).pathname,
				)
			) {
				islandRequests.push(request.url())
			}
		})

		await header.getByRole('link', { name: 'Playlists', exact: true }).click()
		await expect(page).toHaveURL(/\/feed\/playlists$/u)
		await expect(page.locator('html')).toHaveAttribute('data-e2e-navigated', '')
		await expect(header).toHaveAttribute('data-e2e-persisted', '')
		await expect(subscriptions.getByRole('link', { name: 'Feed failure test' })).toBeVisible()
		await expect(header.locator('[data-live-count]')).toHaveCount(1)
		expect(islandRequests).toEqual([])
	})

	test.describe('drawer on a phone', () => {
		test.use({ viewport: { width: 390, height: 844 } })

		test('Search closes the open drawer and takes focus, while the rest of the page stays behind the drawer', async ({
			page,
		}) => {
			await signUp(page)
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

			// Below desktop the search is folded into a toggle beside the avatar.
			await page.getByRole('button', { name: 'Search', exact: true }).click()
			await expect(drawer).not.toHaveAttribute('data-sidebar-open')
			await expect(field).toBeFocused()

			// From desktop up the field itself is in the header, and only the watch page, here with a bad id, has the drawer.
			await page.setViewportSize({ width: 1280, height: 800 })
			await page.goto('/watch?v=bad')
			await menu.click()
			await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')
			await field.click()
			await expect(drawer).not.toHaveAttribute('data-sidebar-open')
			await expect(field).toBeFocused()
		})

		test('Menu opens the drawer when pressed before page-load, and page-load keeps it open', async ({
			page,
		}) => {
			await signUp(page)
			await holdPageLoad(page)
			await page.goto('/feed/history')
			await expect(page.locator('html')).toHaveAttribute('data-held-page-loads', '1')

			const drawer = page.locator('#app-sidebar')
			const menu = page.getByRole('button', { name: 'Menu', exact: true })
			await menu.click()
			await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')
			await expect(menu).toHaveAttribute('aria-expanded', 'true')
			await expect(page.locator('main')).toHaveAttribute('inert', '')

			// The late page-load (dispatched synchronously) leaves the drawer, and its focus trap, as the press left them.
			await releasePageLoad(page)
			await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')
			await expect(menu).toHaveAttribute('aria-expanded', 'true')
			await expect(page.locator('main')).toHaveAttribute('inert', '')

			await page.keyboard.press('Escape')
			await expect(drawer).not.toHaveAttribute('data-sidebar-open')
			await expect(menu).toHaveAttribute('aria-expanded', 'false')
			await expect(page.locator('main')).not.toHaveAttribute('inert')
		})

		test('Menu opens the drawer when pressed between a client navigation and its page-load', async ({
			page,
		}) => {
			await signUp(page)
			await holdPageLoad(page)
			await page.goto('/feed/history')
			await releasePageLoad(page)

			const drawer = page.locator('#app-sidebar')
			const menu = page.getByRole('button', { name: 'Menu', exact: true })
			await menu.click()
			await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')

			// The router swaps the new page in; the hold keeps its page-load back. The current row is marked at the swap.
			await drawer.getByRole('link', { name: 'Live', exact: true }).click()
			await expect(page).toHaveURL(/\/feed\/live$/u)
			await expect(drawer.getByRole('link', { name: 'Live', exact: true })).toHaveAttribute(
				'aria-current',
				'page',
			)
			// The swap already ends the last page's drawer, so the press opens it on the new page.
			await expect(drawer).not.toHaveAttribute('data-sidebar-open')
			await menu.click()
			await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')
			await expect(menu).toHaveAttribute('aria-expanded', 'true')
			await expect(page.locator('main')).toHaveAttribute('inert', '')

			await releasePageLoad(page)
			await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')
			await expect(menu).toHaveAttribute('aria-expanded', 'true')
			await expect(page.locator('main')).toHaveAttribute('inert', '')
		})

		test('one press on Menu toggles the drawer once after several client navigations', async ({
			page,
		}) => {
			await signUp(page)

			const drawer = page.locator('#app-sidebar')
			const menu = page.getByRole('button', { name: 'Menu', exact: true })
			// The header persists across client navigations, so a full page load is the only thing that drops this marker.
			const header = page.locator('header[data-slot="header"]')
			await header.evaluate((element) => {
				element.dataset.e2eSameDocument = ''
			})

			for (const [name, url] of [
				['Live', /\/feed\/live$/u],
				['Playlists', /\/feed\/playlists$/u],
				['History', /\/feed\/history$/u],
				['Home', /\/$/u],
			] as const) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- each navigation starts from the page the last one reached
				await menu.click()
				// oxlint-disable-next-line eslint/no-await-in-loop -- each navigation starts from the page the last one reached
				await expect(menu).toHaveAttribute('aria-expanded', 'true')
				// oxlint-disable-next-line eslint/no-await-in-loop -- each navigation starts from the page the last one reached
				await drawer.getByRole('link', { name, exact: true }).click()
				// oxlint-disable-next-line eslint/no-await-in-loop -- each navigation starts from the page the last one reached
				await expect(page).toHaveURL(url)
				// A navigation ends the overlay drawer.
				// oxlint-disable-next-line eslint/no-await-in-loop -- each navigation starts from the page the last one reached
				await expect(drawer).not.toHaveAttribute('data-sidebar-open')
			}

			await expect(header).toHaveAttribute('data-e2e-same-document', '')

			await menu.click()
			await expect(drawer).toHaveAttribute('data-sidebar-open', 'true')
			await expect(menu).toHaveAttribute('aria-expanded', 'true')
			await menu.click()
			await expect(drawer).not.toHaveAttribute('data-sidebar-open')
			await expect(menu).toHaveAttribute('aria-expanded', 'false')
		})
	})

	test.describe('push panel on a wide screen', () => {
		test.use({ viewport: { width: 1280, height: 800 } })

		test('Menu opens the panel when pressed before page-load', async ({ page }) => {
			await signUp(page)
			await holdPageLoad(page)
			await page.goto('/feed/history')
			await expect(page.locator('html')).toHaveAttribute('data-held-page-loads', '1')

			const panel = page.locator('#app-sidebar')
			const menu = page.getByRole('button', { name: 'Menu', exact: true })
			await menu.click()
			await expect(panel).toHaveAttribute('data-sidebar-open', 'true')
			await expect(menu).toHaveAttribute('aria-expanded', 'true')

			await releasePageLoad(page)
			await expect(panel).toHaveAttribute('data-sidebar-open', 'true')
			await expect(menu).toHaveAttribute('aria-expanded', 'true')
			// The push panel never traps focus.
			await expect(page.locator('main')).not.toHaveAttribute('inert')
		})
	})
})
