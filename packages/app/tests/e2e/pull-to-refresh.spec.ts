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

/** Points a stylesheet's `display-mode: standalone` queries at the mode the test browser is really in. */
function appMode(css: string): string {
	return css.replaceAll(/display-mode:\s*standalone/gu, 'display-mode: browser')
}

/**
 * Makes a test browser look like the installed app. Chromium can't emulate `display-mode`, and the
 * gate lives in both script (`matchMedia`) and CSS (`@media`), so both are pointed at the mode the
 * test browser is really in: the script's queries and the stylesheets' (linked or inline).
 */
async function installAsApp(page: Page) {
	await page.addInitScript(() => {
		const real = globalThis.matchMedia.bind(globalThis)

		globalThis.matchMedia = (query) =>
			real(query.replace(/display-mode:\s*standalone/u, 'display-mode: browser'))
	})
	await page.route('**/*', async (route) => {
		const type = route.request().resourceType()

		if (type !== 'document' && type !== 'stylesheet' && type !== 'fetch') {
			await route.continue()

			return
		}

		const response = await route.fetch()
		const contentType = response.headers()['content-type'] ?? ''

		if (!contentType.includes('text/html') && !contentType.includes('text/css')) {
			await route.fulfill({ response })

			return
		}

		// In a page only its `<style>` blocks: the class names that carry the query must stay as they are.

		const text = await response.text()

		const body = contentType.includes('text/css')
			? appMode(text)
			: text.replaceAll(/<style[\s\S]*?<\/style>/gu, appMode)

		await route.fulfill({ response, body })
	})
}

/**
 * Opens the page as the installed app (`display-mode: standalone`) or as a tab in a browser, and
 * counts the router's fetches of it. The persisted indicator carries a mark, so a full reload,
 * which drops it, shows.
 */
async function open(page: Page, mode: 'standalone' | 'browser') {
	const fetches: string[] = []
	const client = await page.context().newCDPSession(page)

	if (mode === 'standalone') {
		await installAsApp(page)
	}

	page.on('request', (request) => {
		if (request.resourceType() === 'fetch' && new URL(request.url()).pathname === '/signin') {
			fetches.push(request.url())
		}
	})

	await page.goto('/signin')
	await page.locator('#pull-to-refresh').evaluate((indicator) => {
		indicator.dataset.kept = 'true'
	})

	return { fetches, client }
}

/** How many `touchmove` listeners the document has, and whether they block scrolling (non-passive). */
async function touchMoveListeners(client: CDPSession) {
	const { result } = await client.send('Runtime.evaluate', { expression: 'document' })

	const { listeners } = await client.send('DOMDebugger.getEventListeners', {
		objectId: result.objectId ?? '',
	})

	return listeners.filter(({ type, passive }) => type === 'touchmove' && !passive).length
}

async function overscrollOfRoot(page: Page) {
	return page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)
}

test.describe('pull to refresh', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

	test.describe('in the installed app', () => {
		test('pulling down from the top fetches the page again without reloading the app', async ({
			page,
		}) => {
			const { fetches, client } = await open(page, 'standalone')

			await pull(client, { x: 195, y: 200 }, 200)

			await expect.poll(() => fetches.length).toBe(1)
			const indicator = page.locator('#pull-to-refresh')
			await expect(indicator).toHaveAttribute('data-state', 'idle')
			await expect(indicator).toHaveAttribute('data-kept', 'true')
			expect(await page.evaluate(() => globalThis.scrollY)).toBe(0)
		})

		test('the page does not rubber-band, and the indicator is there', async ({ page }) => {
			await open(page, 'standalone')

			expect(await overscrollOfRoot(page)).toBe('contain')
			await expect(page.locator('#pull-to-refresh')).toHaveCSS('display', 'flex')
		})

		test('a short pull springs back and fetches nothing', async ({ page }) => {
			const { fetches, client } = await open(page, 'standalone')

			await pull(client, { x: 195, y: 200 }, 50)

			await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
			expect(fetches).toHaveLength(0)
		})

		test('a pull that starts below the top of the page scrolls instead', async ({ page }) => {
			const { fetches, client } = await open(page, 'standalone')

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
			const { fetches, client } = await open(page, 'standalone')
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

		test('the scroll-blocking touchmove listener is there only at the top of the page', async ({
			page,
		}) => {
			const { client } = await open(page, 'standalone')

			await expect.poll(async () => touchMoveListeners(client)).toBe(1)

			await page.evaluate(() => {
				document.body.style.minHeight = '3000px'
				globalThis.scrollTo(0, 600)
			})
			await expect.poll(async () => touchMoveListeners(client)).toBe(0)

			await page.evaluate(() => {
				globalThis.scrollTo(0, 0)
			})
			await expect.poll(async () => touchMoveListeners(client)).toBe(1)
		})
	})

	test.describe('in a browser', () => {
		test('the browser keeps its own pull-to-refresh: the gesture does nothing', async ({
			page,
		}) => {
			const { fetches, client } = await open(page, 'browser')

			await pull(client, { x: 195, y: 200 }, 200)

			await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
			expect(fetches).toHaveLength(0)
		})

		test('the page keeps its overscroll, with no indicator and no touchmove listener', async ({
			page,
		}) => {
			const { client } = await open(page, 'browser')

			expect(await overscrollOfRoot(page)).toBe('auto')
			await expect(page.locator('#pull-to-refresh')).toHaveCSS('display', 'none')
			expect(await touchMoveListeners(client)).toBe(0)
		})

		test('a watch page in focus view still contains the overscroll and locks scrolling', async ({
			page,
		}) => {
			await open(page, 'browser')

			// The watch page marks itself with this attribute (#100); the root's classes read it.
			await page.evaluate(() => {
				const marker = document.createElement('div')
				marker.dataset.watchFocus = 'off'
				document.body.append(marker)
			})
			expect(await overscrollOfRoot(page)).toBe('contain')
			expect(
				await page.evaluate(() => getComputedStyle(document.documentElement).overflowY),
			).not.toBe('hidden')

			await page.evaluate(() => {
				const marker = document.querySelector<HTMLElement>('[data-watch-focus]')

				if (marker) {
					marker.dataset.watchFocus = 'on'
				}
			})
			expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe(
				'hidden',
			)
		})
	})
})
