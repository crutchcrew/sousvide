import { expect, test } from '@playwright/test'

import { openE2eDb, ownAddress, signUp, subscribeTo, userIdOf } from './setup/helpers'
import { stubWatchPage } from './setup/long-lists'

test.describe('home feed', () => {
	// Registration is limited to three per address, so each test registers from its own one.
	test.beforeEach(async ({ page }) => {
		await ownAddress(page)
	})

	test('home feed loads after client-side navigation', async ({ page, baseURL }) => {
		// Fail on any external browser request: the local suite must stay offline.
		await page.route('**/*', async (route) => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(new URL(route.request().url()).origin).toBe(new URL(baseURL!).origin)
			await route.continue()
		})

		const testUser = await signUp(page)

		using db = openE2eDb()

		const userId = userIdOf(testUser.username)

		expect(userId).not.toBe('')

		const channelId = 'UCHomeFeedNavigationTest'
		const createdAt = Date.now()
		db.query('insert into channels (id, title, deleted, createdAt) values (?, ?, ?, ?)').run(
			channelId,
			'Home feed navigation test',
			0,
			createdAt,
		)
		db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
			userId,
			channelId,
			createdAt,
		)

		await page.goto('/account')
		await page.getByRole('link', { name: 'Home', exact: true }).first().click()
		await expect(page.getByRole('heading', { name: 'Nothing new to recommend' })).toBeVisible()
	})

	test('a home feed card keeps the views glyph inline with its count', async ({ page }) => {
		const testUser = await signUp(page)

		using db = openE2eDb()

		const userId = userIdOf(testUser.username)

		expect(userId).not.toBe('')

		const channelId = 'UCHomeFeedViewsGlyphTest'
		const now = Date.now()
		db.query('insert into channels (id, title, deleted, createdAt) values (?, ?, ?, ?)').run(
			channelId,
			'Views glyph test',
			0,
			now,
		)
		db.query(
			'insert into videos (id, channelId, title, duration, views, publishedAt, updatedAt) values (?, ?, ?, ?, ?, ?, ?)',
		).run('glyphTest01', channelId, 'Views glyph test video', 1249, 1_100_000, now - 3_600_000, now)
		db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
			userId,
			channelId,
			now,
		)

		await page.goto('/')
		const glyph = page.locator('[data-feed-grid] [data-slot="views-glyph"]').first()
		await expect(glyph).toBeVisible()

		// The feed arrives as a partial, so the glyph's size must not depend on page-scoped CSS.
		await expect(glyph).toHaveCSS('display', 'inline-block')
		const glyphBox = await glyph.boundingBox()
		const countBox = await page.locator('[data-feed-grid]').getByText('1.1M').first().boundingBox()

		expect(glyphBox?.height).toBeLessThan(countBox?.height ?? 0)
		expect(Math.abs((glyphBox?.y ?? 0) - (countBox?.y ?? 0))).toBeLessThan(countBox?.height ?? 0)
	})

	test('a feed that cannot be loaded ends in an error with a retry, not in a skeleton', async ({
		page,
	}) => {
		const testUser = await signUp(page)
		subscribeTo(testUser.username, 'UCHomeFeedFailureTestXYZ')

		let failing = true
		await page.route('**/partials/home-feed', async (route) => {
			await (failing ? route.fulfill({ status: 500, body: 'unavailable' }) : route.continue())
		})

		await page.goto('/')
		await expect(page.getByRole('heading', { name: "Couldn't load your feed" })).toBeVisible()
		// The skeleton grid is gone: nothing is left that looks like a feed still loading.
		await expect(page.locator('[data-home-feed] [data-slot="skeleton"]')).toHaveCount(0)

		failing = false
		await page.getByRole('button', { name: 'Try again' }).click()
		await expect(page.getByRole('heading', { name: 'Nothing new to recommend' })).toBeVisible()
	})

	test('the feed is asked for once, without waiting for the images of the page', async ({
		page,
	}) => {
		const testUser = await signUp(page)
		subscribeTo(testUser.username, 'UCHomeFeedStartTestWXYZa')

		const image = Promise.withResolvers<null>()
		let requests = 0
		let held = false

		await page.route('**/partials/home-feed', async (route) => {
			requests += 1
			await route.continue()
		})
		await page.route('**/held.png', async (route) => {
			held = true
			await image.promise
			await route.fulfill({ status: 404 })
		})
		await page.route('/', async (route) => {
			const response = await route.fetch()
			const html = await response.text()
			await route.fulfill({
				response,
				body: html.replace('</body>', '<img src="/held.png" alt="" /></body>'),
			})
		})

		await page.goto('/', { waitUntil: 'commit' })
		await expect(page.getByRole('heading', { name: 'Nothing new to recommend' })).toBeVisible()
		expect(held).toBe(true)

		image.resolve(null)
		await page.waitForLoadState('load')
		// The page-load event follows the load event, and must not ask again.
		await page.evaluate(
			async () =>
				new Promise((resolve) => {
					setTimeout(resolve, 200)
				}),
		)
		expect(requests).toBe(1)
	})

	test('Back shows the feed that was left, and the Home link shows other videos', async ({
		page,
	}) => {
		const testUser = await signUp(page)

		const channelIds = Array.from({ length: 30 }, (_, index) =>
			`UCHomeFeedBackTest${index}`.padEnd(24, 'x'),
		)

		for (const channelId of channelIds) {
			subscribeTo(testUser.username, channelId)
		}

		using db = openE2eDb()
		const now = Date.now()

		// Two pages of videos, so a refresh has others to show.
		for (const [index, channelId] of [
			...channelIds,
			...channelIds,
			...channelIds,
			...channelIds,
		].entries()) {
			db.query(
				'insert into videos (id, channelId, title, duration, views, publishedAt, updatedAt) values (?, ?, ?, 600, 1000, ?, ?)',
			).run(`back${index}`.padEnd(11, 'x'), channelId, `Back ${index}`, now - 3_600_000, now)
		}

		await stubWatchPage(page)
		await page.goto('/')

		const cards = page.locator('[data-feed-grid] h3 a')
		await expect(cards).toHaveCount(60)

		const left = await cards.allTextContents()
		const opened = cards.nth(30)
		await opened.scrollIntoViewIfNeeded()
		await opened.click()
		await expect(page).toHaveURL(/\/watch\?/u)
		await page.goBack()

		await expect(cards).toHaveText(left)
		await expect(opened).toBeInViewport()

		await page.getByRole('link', { name: 'Home', exact: true }).first().click()
		await expect(cards).not.toHaveText(left)
		await expect(cards).toHaveCount(60)

		const refreshed = await cards.allTextContents()

		expect(refreshed.filter((title) => left.slice(0, 24).includes(title))).toEqual([])
	})
})
