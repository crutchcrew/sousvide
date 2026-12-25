import { expect, type Page } from '@playwright/test'

import { centreRow } from './helpers'

/* What the specs of lists that load on scroll do with a page. */

export async function scrollToCount(page: Page, rows: string, count: number): Promise<void> {
	await expect(async () => {
		await page.locator(rows).last().scrollIntoViewIfNeeded()
		await expect(page.locator(rows)).toHaveCount(count, { timeout: 1000 })
	}).toPass()
}

/** Answers `/watch` with a page that needs no YouTube, for a trip from a list and back. */
export async function stubWatchPage(page: Page, stub = '/feed/playlists'): Promise<void> {
	await page.route('**/watch?*', async (route) => {
		const response = await route.fetch({
			url: new URL(stub, route.request().url()).href,
		})

		await route.fulfill({ response })
	})
}

/** Refuses the next page once, and expects the list to offer Retry and go on after it. */
export async function failThenRetry(page: Page, rows: string, count: number): Promise<void> {
	await page.route('**/partials/playlist?*', async (route) => route.fulfill({ status: 502 }), {
		times: 1,
	})
	await page.locator(rows).last().scrollIntoViewIfNeeded()
	await expect(page.getByText('Couldn’t load more.').first()).toBeVisible()
	await page.getByRole('button', { name: 'Retry' }).click()
	await expect(page.locator(rows)).toHaveCount(count)
	await expect(page.getByRole('button', { name: 'Retry' })).toBeHidden()
}

/** Follows a row's video and comes back, expecting the row where it was in a list as long as before. */
export async function watchAndReturn(page: Page, rows: string, title: string): Promise<void> {
	const count = await page.locator(rows).count()
	const link = page.getByRole('link', { name: title, exact: true })
	const row = page.locator(rows).filter({ has: link })

	await centreRow(row)

	const before = await row.boundingBox()

	await row.getByRole('link', { name: title, exact: true }).click()
	await expect(page).toHaveURL(/\/watch\?/u)
	await expect(page.locator(rows)).toHaveCount(0)
	await page.goBack()
	await expect(page.locator(rows)).toHaveCount(count)
	await expect(row).toBeInViewport()

	const after = await row.boundingBox()

	expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2)
}
