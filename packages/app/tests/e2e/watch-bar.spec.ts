import { expect, test, type Page } from '@playwright/test'

import { register, videoId } from './setup/helpers'

const bar = '[data-slot="header"] [data-watch-bar]'

const home = 'main [data-watch-actions-home]'

test.use({ viewport: { width: 669, height: 951 } })

/** Expects the page's one toolbar in `place`, with nothing left in the other one. */
async function expectActionsIn(page: Page, place: typeof bar | typeof home): Promise<void> {
	await expect(page.locator('[data-watch-actions]')).toHaveCount(1)
	await expect(page.locator(place).getByRole('toolbar', { name: 'Video actions' })).toBeVisible()
}

test.describe('Watch actions in the bar', () => {
	test('one toolbar moves between the bar and the page with its state @youtube', async ({
		page,
	}) => {
		await register(page)
		await page.goto(`/watch?v=${videoId}`)
		await expectActionsIn(page, bar)

		const ratings: string[] = []

		page.on('request', (request) => {
			const body = request.postData()

			if (request.method() === 'PATCH' && body?.includes('"rating"') === true) {
				ratings.push(body)
			}
		})

		const like = page.getByRole('button', { name: 'Like', exact: true })

		await expect(page.locator('astro-island', { has: like })).not.toHaveAttribute('ssr')
		await like.click()
		await expect(like).toBeEnabled()
		await expect(like).toHaveAttribute('aria-pressed', 'true')

		await page.setViewportSize({ width: 390, height: 844 })
		await expectActionsIn(page, home)
		await expect(like).toHaveAttribute('aria-pressed', 'true')

		await page.setViewportSize({ width: 669, height: 951 })
		await expectActionsIn(page, bar)

		await page.setViewportSize({ width: 1280, height: 800 })
		await expectActionsIn(page, home)
		await expect(like).toHaveAttribute('aria-pressed', 'true')

		// Hydrating again on a move would answer one press twice.
		await like.click()
		await expect(like).toBeEnabled()
		await expect(like).toHaveAttribute('aria-pressed', 'false')
		expect(ratings).toEqual(['{"rating":1}', '{"rating":0}'])
	})

	test('a menu open during the move closes, and one press opens it again @youtube', async ({
		page,
	}) => {
		await page.goto(`/watch?v=${videoId}`)
		await expectActionsIn(page, bar)

		const more = page.getByRole('button', { name: 'More actions' })
		const menu = page.getByRole('menu', { name: 'More actions' })

		await expect(page.locator('astro-island', { has: more })).not.toHaveAttribute('ssr')
		await more.click()
		await expect(menu).toBeVisible()

		await page.setViewportSize({ width: 390, height: 844 })
		await expectActionsIn(page, home)
		await expect(menu).toBeHidden()
		await more.click()
		await expect(menu).toBeVisible()
	})

	test('the actions leave the bar with their page and come back with it @youtube', async ({
		page,
	}) => {
		await page.goto(`/watch?v=${videoId}`)
		await expectActionsIn(page, bar)

		await page.getByRole('link', { name: 'Home', exact: true }).click()
		await expect(page).toHaveURL('/')
		await expect(page.locator('[data-watch-actions]')).toHaveCount(0)
		await expect(page.locator(bar)).toBeEmpty()

		await page.goBack()
		await expect(page).toHaveURL(`/watch?v=${videoId}`)
		await expectActionsIn(page, bar)
	})

	test('the focus stays on its action through every move @youtube', async ({ page }) => {
		await page.goto(`/watch?v=${videoId}`)
		await expectActionsIn(page, bar)

		const more = page.getByRole('button', { name: 'More actions' })

		await expect(page.locator('astro-island', { has: more })).not.toHaveAttribute('ssr')
		await more.focus()

		await page.setViewportSize({ width: 390, height: 844 })
		await expectActionsIn(page, home)
		await expect(more).toBeFocused()

		await page.setViewportSize({ width: 669, height: 951 })
		await expectActionsIn(page, bar)
		await expect(more).toBeFocused()

		// An open menu closes for the move, and its button gets the focus.
		await more.press('Enter')
		await expect(page.getByRole('menuitem', { name: 'Share' })).toBeFocused()
		await page.setViewportSize({ width: 1280, height: 800 })
		await expectActionsIn(page, home)
		await expect(more).toBeFocused()
	})

	test('a dialog keeps the focus inside it through a move @youtube', async ({ page }) => {
		await page.goto(`/watch?v=${videoId}`)
		await expectActionsIn(page, bar)

		const more = page.getByRole('button', { name: 'More actions' })

		await expect(page.locator('astro-island', { has: more })).not.toHaveAttribute('ssr')
		await more.click()
		await page.getByRole('menuitem', { name: 'Show transcript' }).click()

		const dialog = page.getByRole('dialog')
		const close = dialog.getByRole('button', { name: 'Close' })

		await close.focus()
		await page.setViewportSize({ width: 390, height: 844 })
		await expect(dialog).toBeVisible()
		await expect(close).toBeFocused()
	})

	test.describe('without script', () => {
		test.use({ javaScriptEnabled: false })

		test('the actions stay on the page @youtube', async ({ page }) => {
			await page.goto(`/watch?v=${videoId}`)
			await expectActionsIn(page, home)
		})
	})

	test('Back goes to the previous page from a video that fails to load', async ({ page }) => {
		await page.goto('/')

		const header = page.getByRole('banner')
		const back = header.getByRole('link', { name: 'Back', exact: true })

		await expect(back).toBeHidden()
		await page.goto('/watch?v=bad')
		await expect(back).toBeVisible()

		// The open search starts beside Back, not over it.
		await header.getByRole('button', { name: 'Search', exact: true }).click()

		const form = await page.locator('#header-search').boundingBox()
		const button = await back.boundingBox()

		expect(form?.x).toBe((button?.x ?? 0) + (button?.width ?? 0) + 8)
		await page.keyboard.press('Escape')

		await back.click()
		await expect(page).toHaveURL('/')
		await expect(back).toBeHidden()
	})
})
