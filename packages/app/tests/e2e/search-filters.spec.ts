import { expect, test, type Page } from '@playwright/test'

import { ownAddress, statusOf } from './setup/helpers'
import { scrollToCount } from './setup/long-lists'
import { startOfflineInstance } from './setup/private-session'

const ROWS = '[data-load-more-list] > article'

/** Expects the results of one YouTube request, whose fields `setup/search-filters-youtube.ts` puts in the titles. */
async function expectAsked(page: Page, asked: string): Promise<void> {
	await expect(page.locator(ROWS).first()).toContainText(`[cats ${asked}] 1.1`)
}

async function openFilters(page: Page): Promise<void> {
	await page.locator('summary', { hasText: /filter/iu }).click()
	await expect(page.getByRole('form', { name: 'Filters' })).toBeVisible()
}

/** Changes the filters after the second page, loads more, goes back and resets. */
async function changeAndReset(page: Page): Promise<void> {
	await ownAddress(page)
	await page.goto('/search?q=cats&duration=long')
	await expectAsked(page, '|3=2')
	await scrollToCount(page, ROWS, 40)
	await expect(page.locator(ROWS).last()).toContainText('[cats |3=2] 2.20')

	await openFilters(page)
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
	).toBeLessThanOrEqual(0)
	await page.getByLabel('Upload date').selectOption('This week')
	await page.getByLabel('Sort by').selectOption('Popularity')
	await page.getByRole('checkbox', { name: 'Subtitles' }).check()
	await page.getByRole('button', { name: 'Apply filters' }).click()

	// From the first page, and the next ones have the new filters too.
	await expectAsked(page, '1=3|1=3 3=2 5=1')
	await expect(page).not.toHaveURL(/cursor/u)
	await scrollToCount(page, ROWS, 60)
	await expect(page.locator(ROWS).last()).toContainText('[cats 1=3|1=3 3=2 5=1] 3.20')

	await page.goBack()
	await expect(page).toHaveURL(/\?q=cats&duration=long$/u)
	await expectAsked(page, '|3=2')
	await openFilters(page)
	await expect(page.getByLabel('Duration')).toHaveValue('long')
	await expect(page.getByLabel('Upload date')).toHaveValue('')

	await page.getByRole('link', { name: 'Reset filters' }).click()
	await expectAsked(page, '|')
	await expect(page).toHaveURL(/\?q=cats$/u)
	await expect(page.getByRole('link', { name: 'Reset filters' })).toHaveCount(0)
}

test.describe('search filters', () => {
	let instance: Awaited<ReturnType<typeof startOfflineInstance>>

	test.beforeAll(async () => {
		instance = await startOfflineInstance('./tests/e2e/setup/search-filters-youtube.ts')
	})

	test.afterAll(async () => {
		await instance.stop()
	})

	test('change after the second page, load more, go back and reset on desktop', async ({
		browser,
	}) => {
		const context = await browser.newContext({
			baseURL: instance.baseURL,
			viewport: { width: 1280, height: 800 },
		})

		await changeAndReset(await context.newPage())
		await context.close()
	})

	test('change after the second page, load more, go back and reset on a phone', async ({
		browser,
	}) => {
		const context = await browser.newContext({
			baseURL: instance.baseURL,
			viewport: { width: 375, height: 700 },
		})

		await changeAndReset(await context.newPage())
		await context.close()
	})

	test('a filtered URL restores its controls, and a type keeps the filters it takes', async ({
		browser,
	}) => {
		const context = await browser.newContext({ baseURL: instance.baseURL })
		const page = await context.newPage()

		await ownAddress(page)
		await page.goto(
			'/search?q=cats&type=videos&date=month&duration=medium&sort=popularity&features=hd&features=4k',
		)
		await expectAsked(page, '1=3|1=4 2=1 3=5 4=1 14=1')
		await openFilters(page)
		await expect(page.getByLabel('Upload date')).toHaveValue('month')
		await expect(page.getByLabel('Duration')).toHaveValue('medium')
		await expect(page.getByLabel('Sort by')).toHaveValue('popularity')
		await expect(page.getByRole('checkbox', { name: 'HD' })).toBeChecked()
		await expect(page.getByRole('checkbox', { name: '4K' })).toBeChecked()
		await expect(page.getByRole('checkbox', { name: 'Subtitles' })).not.toBeChecked()

		const types = page.getByRole('navigation', { name: 'Result type' })

		await types.getByRole('link', { name: 'Shorts' }).click()
		await expectAsked(page, '1=3|2=9')
		await expect(page).toHaveURL(/\?q=cats&type=shorts&sort=popularity$/u)
		await openFilters(page)
		await expect(page.getByLabel('Duration')).toHaveCount(0)

		// Neither the page nor its partial shows results YouTube would not have narrowed or ordered.
		const refused = ['/search', '/partials/search'].flatMap((path) =>
			['sort=date', 'type=shorts&duration=long'].map(async (filters) =>
				statusOf(page, `${path}?q=cats&cursor=x&viewer=guest&${filters}`),
			),
		)

		expect(await Promise.all(refused)).toEqual([400, 400, 400, 400])
		await context.close()
	})

	test('without JavaScript the form and the next page keep the query and the filters', async ({
		browser,
	}) => {
		const context = await browser.newContext({
			baseURL: instance.baseURL,
			javaScriptEnabled: false,
		})

		const page = await context.newPage()

		await ownAddress(page)
		await page.goto('/search?q=cats&type=live')
		await openFilters(page)
		await page.getByLabel('Upload date').selectOption('Today')
		await page.getByRole('checkbox', { name: '4K' }).check()
		await page.getByRole('button', { name: 'Apply filters' }).click()
		await expectAsked(page, '|1=2 2=1 8=1 14=1')

		await page.getByRole('link', { name: 'More results' }).click()
		await expect(page).toHaveURL(/\?q=cats&type=live&date=today&features=4k&cursor=/u)
		await expect(page.locator(ROWS).first()).toContainText('[cats |1=2 2=1 8=1 14=1] 2.1')
		await openFilters(page)
		await expect(page.getByLabel('Upload date')).toHaveValue('today')
		await expect(page.getByRole('checkbox', { name: '4K' })).toBeChecked()
		await context.close()
	})

	test('in a right-to-left language the reset link stays clear of the filters button', async ({
		browser,
	}) => {
		const context = await browser.newContext({
			baseURL: instance.baseURL,
			viewport: { width: 375, height: 700 },
		})

		const page = await context.newPage()

		await ownAddress(page)
		await page.goto('/search?q=cats&duration=long&hl=en-XB')
		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

		const button = await page
			.locator('main summary')
			.evaluate((element) => element.getBoundingClientRect().left)

		const reset = await page
			.locator('main details + a')
			.evaluate((element) => element.getBoundingClientRect().right)

		expect(reset).toBeLessThanOrEqual(button)
		await context.close()
	})
})
