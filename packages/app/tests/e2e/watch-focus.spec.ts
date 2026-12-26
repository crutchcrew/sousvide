import { expect, test, type Locator, type Page } from '@playwright/test'

import { videoId } from './setup/helpers'
import { touchMoveListeners } from './setup/pull-to-refresh'

const portrait = { width: 412, height: 915 }

const siteHeader = '[data-slot="header"]'

test.use({ hasTouch: true, isMobile: true, viewport: portrait })

async function visibleBox(locator: Locator) {
	const box = await locator.boundingBox()

	if (box === null) {
		throw new Error(`No visible box for ${locator.toString()}`)
	}

	return box
}

async function centreOf(locator: Locator): Promise<{ x: number; y: number }> {
	const box = await visibleBox(locator)

	return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function pull(page: Page, { x, y }: { x: number; y: number }, dy: number): Promise<void> {
	const session = await page.context().newCDPSession(page)

	try {
		await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })

		for (let distance = 10; distance <= Math.abs(dy); distance += 10) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Chromium must finish dispatching each touch move before the next.
			await session.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ x, y: y + Math.sign(dy) * distance }],
			})
		}

		await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
	} finally {
		await session.detach()
	}
}

async function openWatch(page: Page): Promise<void> {
	await page.goto(`/watch?v=${videoId}`)
	await expect(page.locator('video')).toBeVisible()
}

async function enterFocus(page: Page, distance = 160): Promise<void> {
	await pull(page, await centreOf(page.locator('h1')), distance)
	await expect(page.locator('[data-watch-focus]')).toHaveAttribute('data-watch-focus', 'on')
}

test.describe('Watch focus', () => {
	test('a pull down on the title hides the page and centres the video @youtube', async ({
		page,
	}) => {
		await openWatch(page)
		await enterFocus(page, 100)

		const header = page.locator(siteHeader)
		const exit = page.getByRole('button', { name: 'Show the page' })

		await expect(header).toBeHidden()
		await expect(page.locator('h1')).toBeHidden()
		const player = await centreOf(page.locator('[data-watch-player]'))

		expect(Math.abs(player.y - portrait.height / 2)).toBeLessThan(2)
		await expect(exit).toBeVisible()
		await exit.tap()
		await expect(page.locator('[data-watch-focus]')).toHaveAttribute('data-watch-focus', 'off')
		await expect(header).toBeVisible()
	})

	test('a pull down enters focus without the Fullscreen API @youtube', async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(document, 'fullscreenElement', { value: undefined })
		})
		await openWatch(page)
		await enterFocus(page)
	})

	test('a drag on the player or a short pull leaves the page as it is @youtube', async ({
		page,
	}) => {
		await openWatch(page)

		const watch = page.locator('[data-watch-focus]')
		const title = page.locator('h1')

		await pull(page, await centreOf(page.locator('[data-watch-player]')), 160)
		await expect(watch).toHaveAttribute('data-watch-focus', 'off')
		await pull(page, await centreOf(title), 40)
		await expect(watch).toHaveAttribute('data-watch-focus', 'off')

		// The upstream page can fit without scrolling in the tall viewport, especially before comments load.
		await page.setViewportSize({ ...portrait, height: 540 })
		await page.evaluate(() => {
			globalThis.scrollTo(0, 200)
		})
		await expect.poll(async () => page.evaluate(() => globalThis.scrollY)).toBeGreaterThan(0)
		await expect(title).toBeInViewport()
		await pull(page, await centreOf(title), 160)
		await expect(watch).toHaveAttribute('data-watch-focus', 'off')
	})

	test('a pull whose target unmounts leaves the next player touch alone @youtube', async ({
		page,
	}) => {
		await openWatch(page)

		const watch = page.locator('[data-watch-focus]')
		const title = page.locator('h1')
		const start = { ...(await centreOf(title)), id: 0 }
		const session = await page.context().newCDPSession(page)

		try {
			await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
			await session.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ ...start, y: start.y + 50 }],
			})
			await expect(watch).toHaveAttribute('data-watch-focus', 'pulling')

			// Touch events keep their original target, which can unmount before touchend.
			await title.evaluate((element) => {
				element.replaceWith(element.cloneNode(true))
			})
			await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

			const player = { ...(await centreOf(page.locator('[data-watch-player]'))), id: start.id }

			await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [player] })
			await session.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ ...player, y: player.y + 40 }],
			})
			await expect(watch).toHaveAttribute('data-watch-focus', 'off')
			await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
			await expect(watch).toHaveAttribute('data-watch-focus', 'off')
			await expect(watch).not.toHaveAttribute('style', /--watch-focus-progress/u)
		} finally {
			await session.detach()
		}
	})

	test('the Up next countdown can be cancelled in focus view @youtube', async ({ page }) => {
		await page.addInitScript(() => {
			sessionStorage.setItem(
				'sousvide_queue',
				JSON.stringify([
					{ id: 'dQw4w9WgXcQ', title: 'Queued video', channel: 'Channel', duration: null },
				]),
			)
		})
		await openWatch(page)
		await expect(page.getByRole('link', { name: /Queued video/u })).toBeVisible()
		await enterFocus(page)
		await expect(page.locator('h1')).toBeHidden()

		// Drive the queue's real end-of-video handler without depending on media buffering.
		await page.locator('video').dispatchEvent('ended')

		const card = page.locator('[popover]:popover-open[aria-label="Up next"]')

		await expect(card).toHaveCSS('visibility', 'visible', { timeout: 3000 })
		await expect(card.getByRole('status')).toContainText('Playing in')
		await card.getByRole('button', { name: 'Cancel' }).tap()
		await expect(card).toHaveCount(0)
		await expect(page.locator('[data-watch-focus]')).toHaveAttribute('data-watch-focus', 'on')
	})

	test('a drag up on the black area or Esc brings the page back @youtube', async ({ page }) => {
		await openWatch(page)
		await enterFocus(page)

		const watch = page.locator('[data-watch-focus]')

		await pull(page, { x: portrait.width / 2, y: portrait.height - 40 }, -160)
		await expect(watch).toHaveAttribute('data-watch-focus', 'off')
		await enterFocus(page)
		await page.keyboard.press('Escape')
		await expect(watch).toHaveAttribute('data-watch-focus', 'off')
	})

	test('the video stays fitted and centred after rotation @youtube', async ({ page }) => {
		await openWatch(page)
		await enterFocus(page)

		const player = page.locator('[data-watch-player]')
		const landscape = { width: portrait.height, height: portrait.width }

		await page.setViewportSize(landscape)
		const box = await visibleBox(player)

		expect(box.height).toBe(landscape.height)
		expect(box.y).toBe(0)

		await page.setViewportSize(portrait)
		const centre = await centreOf(player)

		expect(Math.abs(centre.y - portrait.height / 2)).toBeLessThan(2)
	})

	test('only the top of a playable watch page blocks scrolling across navigation @youtube', async ({
		page,
	}) => {
		await openWatch(page)
		const client = await page.context().newCDPSession(page)
		const documentHandle = await page.evaluateHandle(() => document)
		await expect.poll(async () => touchMoveListeners(client)).toBe(1)
		await page.evaluate(() => {
			document.body.style.minHeight = '3000px'
			globalThis.scrollTo(0, 20)
		})
		await expect.poll(async () => touchMoveListeners(client)).toBe(0)
		await page.evaluate(() => {
			globalThis.scrollTo(0, 0)
		})
		await expect.poll(async () => touchMoveListeners(client)).toBe(1)
		await enterFocus(page)

		await page.locator(`${siteHeader} a[aria-label="Home"]`).evaluate((link: HTMLAnchorElement) => {
			link.click()
		})
		await expect(page).toHaveURL('/')
		expect(await documentHandle.evaluate((before) => before === document)).toBe(true)
		await expect.poll(async () => touchMoveListeners(client)).toBe(0)
		await page.goBack()
		await expect(page.locator('[data-watch-focus]')).toHaveAttribute('data-watch-focus', 'off')
		await expect(page.locator(siteHeader)).toBeVisible()
		await expect(page.locator('html')).not.toHaveCSS('overflow', 'hidden')
		await expect.poll(async () => touchMoveListeners(client)).toBe(1)
		await page.locator('h1').tap({ trial: true })
		await enterFocus(page)
	})

	test('a watch page without a player has no focus view', async ({ page }) => {
		await page.goto('/watch?v=bad')
		await expect(page.locator('[data-watch-focus]')).toHaveCount(0)
		await pull(page, await centreOf(page.locator('h1')), 160)
		await expect(page.locator(siteHeader)).toBeVisible()
		await expect(page.locator('[data-watch-focus]')).toHaveCount(0)
	})
})
