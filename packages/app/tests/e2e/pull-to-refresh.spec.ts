import { expect, test } from '@playwright/test'

import {
	holdNavigationToSignUp,
	open,
	overscrollOfRoot,
	pull,
	startNavigationToSignUp,
	touchMoveListeners,
} from './setup/pull-to-refresh'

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

		test('a touch cancelled while the page refreshes leaves the refreshing indicator alone', async ({
			page,
		}) => {
			const { fetches, client } = await open(page, 'standalone')

			// Holds the router's fetch, so the refresh is still pending while the other touch is cancelled.
			const held = Promise.withResolvers<null>()

			await page.route('**/signin', async (route) => {
				if (route.request().resourceType() === 'fetch') {
					await held.promise
				}

				await route.fallback()
			})

			await pull(client, { x: 195, y: 200 }, 200)

			const indicator = page.locator('#pull-to-refresh')
			await expect(indicator).toHaveAttribute('data-state', 'refreshing')

			await client.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [{ x: 100, y: 600 }],
			})
			await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
			await expect(indicator).toHaveAttribute('data-state', 'refreshing')

			held.resolve(null)
			await expect(indicator).toHaveAttribute('data-state', 'idle')
			expect(fetches).toHaveLength(1)
		})

		test('a pull that ends on the watch page, which a navigation reached meanwhile, refreshes nothing', async ({
			page,
		}) => {
			const { fetches, client } = await open(page, 'standalone')
			const finger = { x: 195, y: 200 }

			await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })

			for (let travelled = 10; travelled <= 200; travelled += 10) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- the finger moves one step after another
				await client.send('Input.dispatchTouchEvent', {
					type: 'touchMove',
					touchPoints: [{ ...finger, y: finger.y + travelled }],
				})
			}

			await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'armed')
			// The router's swap isn't needed for this: the gesture reads the address at its end.
			await page.evaluate(() => {
				history.pushState({}, '', '/watch')
			})
			await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

			await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
			expect(fetches).toHaveLength(0)
		})

		test('a pull during a navigation the router has begun leaves that navigation alone', async ({
			page,
		}) => {
			const { fetches, client } = await open(page, 'standalone')
			const { entered, held, signUpFetches } = await holdNavigationToSignUp(page)

			// The router has asked for the sign-up page, and `location` still names the sign-in page.
			await startNavigationToSignUp(page)
			await entered.promise
			expect(new URL(page.url()).pathname).toBe('/signin')

			await pull(client, { x: 195, y: 200 }, 200)
			await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')

			held.resolve(null)
			await expect(page).toHaveURL(/\/signup$/u)
			expect(fetches).toHaveLength(0)
			expect(signUpFetches()).toBe(1)

			// Once the navigation is done a pull refreshes again.
			await pull(client, { x: 195, y: 200 }, 200)
			await expect.poll(signUpFetches).toBe(2)
		})

		test('a fragment link that cancels a pending navigation lets the next pull refresh', async ({
			page,
		}) => {
			const { fetches, client } = await open(page, 'standalone')
			const { entered, held } = await holdNavigationToSignUp(page)

			await startNavigationToSignUp(page)
			await entered.promise

			try {
				await page.evaluate(() => {
					const link = document.createElement('a')
					link.href = '#search'
					document.body.append(link)
					link.click()
				})
				await expect(page).toHaveURL(/\/signin#search$/u)
				await pull(client, { x: 195, y: 200 }, 200)
				await expect.poll(() => fetches.length).toBe(1)
				await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
				await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-kept', 'true')
			} finally {
				held.resolve('abort')
			}
		})

		test('a pull armed before a navigation begins does not refresh when it ends', async ({
			page,
		}) => {
			const { fetches, client } = await open(page, 'standalone')
			const { entered, held } = await holdNavigationToSignUp(page)
			const finger = { x: 195, y: 200 }

			await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })

			for (let travelled = 10; travelled <= 200; travelled += 10) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- the finger moves one step after another
				await client.send('Input.dispatchTouchEvent', {
					type: 'touchMove',
					touchPoints: [{ ...finger, y: finger.y + travelled }],
				})
			}

			await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'armed')
			await startNavigationToSignUp(page)
			await entered.promise
			await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

			await expect(page.locator('#pull-to-refresh')).toHaveAttribute('data-state', 'idle')
			held.resolve(null)
			await expect(page).toHaveURL(/\/signup$/u)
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
