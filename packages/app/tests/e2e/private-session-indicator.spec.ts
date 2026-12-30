import { expect, test, type BrowserContext, type Page } from '@playwright/test'

import {
	FEED_VIDEO,
	OTHER_VIDEO,
	progressOf,
	signUp,
	startOfflineInstance,
} from './setup/private-session'
import {
	endPrivate,
	indicator,
	newVisitor,
	playTo,
	startPrivate,
} from './setup/private-session-page'

test.describe('private session indicator', () => {
	let instance: Awaited<ReturnType<typeof startOfflineInstance>>

	let context: BrowserContext

	let page: Page

	test.beforeAll(async () => {
		instance = await startOfflineInstance()
	})

	test.afterAll(async () => {
		await instance.stop()
	})

	test.beforeEach(async ({ browser }) => {
		context = await newVisitor(browser, instance.baseURL)
		page = await context.newPage()
	})

	test.afterEach(async () => {
		await context.close()
	})

	test('ending the session says a video stays unrecorded only once its player keeps it so', async () => {
		const userId = await signUp(page, instance.database)

		await startPrivate(page)

		const release = Promise.withResolvers<true>()

		// The player's island loads, but the header's is there first.
		await page.route(/\/watch-player[^/]*\.js/u, async (route) => {
			await release.promise
			await route.continue()
		})
		await page.goto(`/watch?v=${OTHER_VIDEO}`, { waitUntil: 'commit' })
		await endPrivate(page)
		await expect(page.getByText('Private session ended', { exact: true })).toBeVisible()
		await expect(page.locator('video')).toHaveCount(0)
		release.resolve(true)

		// And it does record, as the message left open.
		await playTo(page, 25)
		await expect.poll(() => progressOf(instance.database, userId, OTHER_VIDEO)).toBe(25)

		await startPrivate(page)
		await endPrivate(page)
		await expect(
			page.getByText('Private session ended. This video stays unrecorded until you open it again.'),
		).toBeVisible()
		await playTo(page, 50)
		// A later video's position arrives, so this one's would have too.
		await page.goto(`/watch?v=${FEED_VIDEO}`)
		await playTo(page, 12)
		await expect.poll(() => progressOf(instance.database, userId, FEED_VIDEO)).toBe(12)
		expect(progressOf(instance.database, userId, OTHER_VIDEO)).toBe(25)
	})

	test('the indicator stays beside the open search on a narrow screen, and works there', async () => {
		await page.setViewportSize({ width: 320, height: 700 })
		await signUp(page, instance.database)
		await startPrivate(page)

		const banner = page.getByRole('banner')
		const search = banner.getByRole('combobox', { name: 'Search' })

		await banner.getByRole('button', { name: 'Search', exact: true }).click()
		await expect(search).toBeFocused()
		await search.fill('offline')
		await expect(indicator(page)).toBeInViewport({ ratio: 1 })

		const form = await page.locator('#header-search').boundingBox()
		const mask = await indicator(page).boundingBox()

		// Beside the field, which still has room for a query, and not over it.
		expect(form?.width).toBeGreaterThan(200)
		expect((form?.x ?? 0) + (form?.width ?? 0)).toBeLessThanOrEqual(mask?.x ?? 0)

		// Its menu opens and closes over the search, which keeps its text.
		await indicator(page).press('Enter')
		await expect(page.getByRole('menuitem', { name: 'End private session' })).toBeFocused()
		await page.keyboard.press('Escape')
		await expect(page.getByRole('menuitem', { name: 'End private session' })).toBeHidden()
		await expect(indicator(page)).toBeFocused()
		await expect(search).toHaveValue('offline')
		await endPrivate(page)
		await expect(search).toHaveValue('offline')

		// Without the session the field takes the whole row again.
		const wide = await page.locator('#header-search').boundingBox()

		expect((wide?.x ?? 0) + (wide?.width ?? 0)).toBe(320 - 8)
		await search.press('Escape')
		await expect(search).toBeHidden()
		await expect(banner.getByRole('button', { name: 'Search', exact: true })).toBeFocused()
	})

	test('the indicator gives its label up for the open search on a tablet', async () => {
		await page.setViewportSize({ width: 834, height: 1112 })
		await signUp(page, instance.database)
		await startPrivate(page)

		const banner = page.getByRole('banner')
		const text = indicator(page).getByText('Private', { exact: true })

		await expect(text).toBeVisible()
		await banner.getByRole('button', { name: 'Search', exact: true }).click()
		await expect(banner.getByRole('combobox', { name: 'Search' })).toBeFocused()
		await expect(text).toBeHidden()

		const form = await page.locator('#header-search').boundingBox()
		const mask = await indicator(page).boundingBox()

		expect((form?.x ?? 0) + (form?.width ?? 0)).toBeLessThanOrEqual(mask?.x ?? 0)
	})
})
