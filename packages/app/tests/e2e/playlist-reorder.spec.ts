import { expect, test } from '@playwright/test'

import {
	COUNT,
	ORDER,
	centreOf,
	countMoves,
	expectAtRest,
	expectNoSlides,
	expectScrollStopped,
	gripAt,
	lift,
	moved,
	openPlaylist,
	rowAt,
	savedOrder,
	slideFinger,
	topOf,
	touch,
	videoIdAt,
} from './setup/playlist-reorder'

test.describe('playlist reorder', () => {
	test.beforeEach(async ({ page }) => {
		// Registration is limited to three per address, so each test registers from its own one.
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('drags the third row past the fold to the fortieth place', async ({ page }) => {
		const playlistId = await openPlaylist(page)
		const moves = countMoves(page)
		const list = page.locator('#playlist-list')
		const height = await list.evaluate((element: HTMLElement) => element.offsetHeight)
		const start = await lift(page, 2)

		// The row follows the pointer, and the next one makes room, without a change to the page's layout.
		const grabbed = await topOf(rowAt(page, 2))

		await page.mouse.move(start.x, start.y + 100, { steps: 5 })
		await expect.poll(async () => topOf(rowAt(page, 2))).toBeCloseTo(grabbed + 80, 0)
		await expect(rowAt(page, 3)).toHaveAttribute('style', /translate: 0(?:px)? -\d/u)
		expect(await list.evaluate((element: HTMLElement) => element.offsetHeight)).toBe(height)

		await page.mouse.move(start.x, 700, { steps: 5 })
		await expect(rowAt(page, 39)).toBeInViewport({ ratio: 1 })
		await page.mouse.move(start.x, 400, { steps: 5 })
		await expectScrollStopped(page)

		// Over the place of the fortieth row, which has made room already if the lifted one is past it.
		const slot = await rowAt(page, 39).evaluate((row: HTMLElement) => {
			const listTop = row.parentElement?.getBoundingClientRect().top ?? 0
			const offset = row.parentElement?.offsetTop ?? 0

			return listTop + row.offsetTop - offset + row.offsetHeight / 2
		})

		await page.mouse.move(start.x, slot, { steps: 5 })
		await expect(rowAt(page, 39)).toHaveAttribute('style', /translate/u)

		await expectNoSlides(page)

		const below = await topOf(rowAt(page, 40))

		await page.mouse.up()
		await expectAtRest(page)
		// The rows are where they were seen before the drop.
		expect(await topOf(rowAt(page, 40))).toBeCloseTo(below, 0)
		await expect(page.locator('#playlist-live')).toContainText('Order 2 moved to position 40 of')
		await expect.poll(() => savedOrder(playlistId)).toEqual(moved(2, 39))
		expect(moves()).toBe(1)

		await page.reload()
		await expect(page.locator('#playlist-list > li').nth(39)).toHaveAttribute(
			'data-video-id',
			videoIdAt(2),
		)
	})

	test('loads the next page for a row held at the end of the list', async ({ page }) => {
		const playlistId = await openPlaylist(page)
		const start = await lift(page, 0)

		await page.mouse.move(start.x, 715, { steps: 5 })
		await expect(page.locator('#playlist-list > li')).toHaveCount(COUNT)
		await expect(rowAt(page, COUNT - 1)).toHaveAttribute('style', /translate/u)
		await page.mouse.up()
		await expect.poll(() => savedOrder(playlistId)).toEqual(moved(0, COUNT - 1))
		await expectAtRest(page)
	})

	test('Escape puts the row back and saves nothing', async ({ page }) => {
		const playlistId = await openPlaylist(page)
		const moves = countMoves(page)
		const before = await topOf(rowAt(page, 1))
		const start = await lift(page, 1)

		await page.mouse.move(start.x, start.y + 250, { steps: 5 })
		await expect(rowAt(page, 3)).toHaveAttribute('style', /translate/u)
		await page.keyboard.press('Escape')
		await expectAtRest(page)
		expect(await topOf(rowAt(page, 1))).toBeCloseTo(before, 0)

		// The button is still down: neither moving on nor letting go does anything.
		await page.mouse.move(start.x, start.y + 300, { steps: 5 })
		await page.mouse.up()
		await expectAtRest(page)
		expect(moves()).toBe(0)
		expect(savedOrder(playlistId)).toEqual(ORDER)
	})

	test('arrow keys slide the row, or swap it at once with reduced motion', async ({ page }) => {
		const playlistId = await openPlaylist(page)

		async function press(key: string) {
			return gripAt(page, 1).evaluate((grip, pressed) => {
				grip.focus()
				grip.dispatchEvent(new KeyboardEvent('keydown', { key: pressed, bubbles: true }))

				return grip.closest('li')?.getAnimations().length
			}, key)
		}

		expect(await press('ArrowDown')).toBe(1)
		await expect(page.locator('#playlist-live')).toContainText('Order 1 moved to position 3 of')
		await expect(gripAt(page, 1)).toBeFocused()

		await page.emulateMedia({ reducedMotion: 'reduce' })
		expect(await press('ArrowUp')).toBe(0)
		expect(await press('ArrowUp')).toBe(0)
		await expect(page.locator('#playlist-live')).toContainText('Order 1 moved to position 1 of')
		await expect(gripAt(page, 1)).toBeFocused()
		await expect.poll(() => savedOrder(playlistId)).toEqual(moved(1, 0))

		// Key repeat past the fold and back, faster than the slides: the row stays on the screen, below the header.
		await page.emulateMedia({ reducedMotion: 'no-preference' })

		for (const key of ['ArrowDown', 'ArrowUp']) {
			for (let step = 0; step < 12; step += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- one key press after another
				await page.keyboard.press(key)
			}

			// oxlint-disable-next-line eslint/no-await-in-loop -- see above
			await expectAtRest(page)
			// oxlint-disable-next-line eslint/no-await-in-loop -- see above
			const top = await topOf(rowAt(page, 1))

			expect(top).toBeGreaterThanOrEqual(52)
			expect(top).toBeLessThan(620)
		}
	})

	test('a move that is not saved puts the list back, and the moves after it are not sent', async ({
		page,
	}) => {
		const playlistId = await openPlaylist(page)
		const moves = countMoves(page)
		const answer = Promise.withResolvers<null>()

		await page.route('**/api/playlists/**', async (route) => {
			await answer.promise
			await route.fulfill({ status: 500 })
		})

		const start = await lift(page, 0)

		await page.mouse.move(start.x, start.y + 150, { steps: 5 })
		await page.mouse.up()
		await expect.poll(moves).toBe(1)
		// Waits for the first move, and counts on it.
		await gripAt(page, 4).press('ArrowUp')

		const reloaded = page.waitForEvent('load')

		answer.resolve(null)
		await reloaded
		await expect(page.locator('#playlist-list > li').first()).toHaveAttribute(
			'data-video-id',
			videoIdAt(0),
		)
		expect(moves()).toBe(1)
		expect(savedOrder(playlistId)).toEqual(ORDER)
	})

	test.describe('by touch', () => {
		test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

		// oxlint-disable-next-line eslint/max-statements -- One finger after another on the same list.
		test('a held row is lifted, a swipe scrolls and a cancelled touch puts the row back', async ({
			page,
		}) => {
			const playlistId = await openPlaylist(page)
			const moves = countMoves(page)
			const client = await page.context().newCDPSession(page)

			const title = page.getByRole('link', { name: 'Order 1', exact: true })
			const start = await centreOf(title)

			// Held, on the link of its video: the row is lifted, and letting go doesn't open the video.
			await touch(client, 'touchStart', start)
			await expect(rowAt(page, 1)).toHaveAttribute('data-dragging')
			await slideFinger(client, start, 200)
			expect(await page.evaluate(() => window.scrollY)).toBe(0)
			await expect(rowAt(page, 2)).toHaveAttribute('style', /translate/u)
			await touch(client, 'touchEnd')
			await expect.poll(() => savedOrder(playlistId)).not.toEqual(ORDER)
			await expectAtRest(page)

			const saved = savedOrder(playlistId)
			const to = saved.indexOf(videoIdAt(1))

			expect(to).toBeGreaterThan(1)
			expect(saved).toEqual(moved(1, to))
			expect(moves()).toBe(1)
			await expect(page).toHaveURL(/\/playlist\?/u)

			// The system takes the touch, for a call or a gesture of its own.
			const other = await centreOf(page.getByRole('link', { name: 'Order 0', exact: true }))

			await touch(client, 'touchStart', other)
			await expect(rowAt(page, 0)).toHaveAttribute('data-dragging')
			await slideFinger(client, other, 200)
			await touch(client, 'touchCancel')
			await expectAtRest(page)

			// The grip lifts the row at once.
			await touch(client, 'touchStart', await centreOf(gripAt(page, 0)))
			await expect(rowAt(page, 0)).toHaveAttribute('data-dragging', '', { timeout: 200 })
			await touch(client, 'touchEnd')
			await expectAtRest(page)

			// A swipe over the same rows scrolls.
			await touch(client, 'touchStart', { x: start.x, y: 600 })
			await slideFinger(client, { x: start.x, y: 600 }, -400)
			await expect(page.locator('#playlist-list > [data-dragging]')).toHaveCount(0)
			await touch(client, 'touchEnd')
			await expect.poll(async () => page.evaluate(() => window.scrollY)).toBeGreaterThan(200)
			expect(moves()).toBe(1)
			expect(savedOrder(playlistId)).toEqual(saved)
		})
	})
})
