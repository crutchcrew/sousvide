import { expect, test, type CDPSession, type Page } from '@playwright/test'

/** Drags a finger from `from` down by `distance` pixels in small steps, the way a thumb would. */
async function pull(client: CDPSession, from: { x: number; y: number }, distance: number) {
	await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })

	for (let travelled = 10; travelled <= distance; travelled += 10) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- the finger moves one step after another
		await client.send('Input.dispatchTouchEvent', {
			type: 'touchMove',
			touchPoints: [{ x: from.x, y: from.y + travelled }],
		})
	}

	await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/**
 * Opens the page and counts the router's fetches of it. The persisted indicator carries a mark, so
 * a full reload, which drops it, shows.
 */
async function openWatching(page: Page) {
	const fetches: string[] = []

	page.on('request', (request) => {
		if (request.resourceType() === 'fetch' && new URL(request.url()).pathname === '/signin') {
			fetches.push(request.url())
		}
	})

	await page.goto('/signin')
	await page.locator('#pull-to-refresh').evaluate((indicator) => {
		indicator.dataset.kept = 'true'
	})

	return fetches
}

test.describe('pull to refresh', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

	test('pulling down from the top fetches the page again without reloading the app', async ({
		page,
	}) => {
		const fetches = await openWatching(page)
		const client = await page.context().newCDPSession(page)

		await pull(client, { x: 195, y: 200 }, 200)

		await expect.poll(() => fetches.length).toBe(1)
		const indicator = page.locator('#pull-to-refresh')
		await expect(indicator).toHaveAttribute('data-state', 'idle')
		await expect(indicator).toHaveAttribute('data-kept', 'true')
		expect(await page.evaluate(() => globalThis.scrollY)).toBe(0)
	})

	test('a short pull springs back and fetches nothing', async ({ page }) => {
		const fetches = await openWatching(page)
		const client = await page.context().newCDPSession(page)

		await pull(client, { x: 195, y: 200 }, 50)

		await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
		expect(fetches).toHaveLength(0)
	})

	test('a pull that starts below the top of the page scrolls instead', async ({ page }) => {
		const fetches = await openWatching(page)
		const client = await page.context().newCDPSession(page)

		await page.evaluate(() => {
			document.body.style.minHeight = '3000px'
			globalThis.scrollTo(0, 300)
		})
		await pull(client, { x: 195, y: 200 }, 200)

		await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
		expect(fetches).toHaveLength(0)
	})

	test('a second finger touching and lifting does not complete the first finger’s pull', async ({
		page,
	}) => {
		const fetches = await openWatching(page)
		const client = await page.context().newCDPSession(page)
		const first = { x: 195, y: 200, id: 1 }

		await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] })

		for (let travelled = 10; travelled <= 200; travelled += 10) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- the finger moves one step after another
			await client.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ ...first, y: first.y + travelled }],
			})
		}

		const held = { ...first, y: first.y + 200 }
		const second = { x: 300, y: 500, id: 2 }
		await client.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [held, second],
		})
		await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [held] })

		await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
		expect(fetches).toHaveLength(0)

		await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
		expect(fetches).toHaveLength(0)
	})
})
