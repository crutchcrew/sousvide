import { expect, type Page, test } from '@playwright/test'

import { feedCardFactory } from '#tests/factories/feed-card'

import { openE2eDb, openSidebar, ownAddress, signUp, subscribeTo } from './setup/helpers'

/** A scrollbar that takes up room narrows the page, but not the width `sizes` goes by. */
const SCROLLBAR = 'body { margin-inline-end: 15px }'

/** The width of the first card's thumbnail, and of the image the browser chose for it. */
async function firstThumbnail(page: Page) {
	const image = page.locator('[data-slot="video-card"] img[data-slot="image"]').first()
	await expect
		.poll(async () => image.evaluate((element: HTMLImageElement) => element.currentSrc))
		.not.toBe('')

	return image.evaluate((element: HTMLImageElement) => ({
		shown: Math.floor(element.getBoundingClientRect().width),
		chosen: Number(new URL(element.currentSrc).searchParams.get('w')),
	}))
}

test.describe('video card thumbnails', () => {
	test.use({ deviceScaleFactor: 1 })

	test.beforeEach(async ({ page }) => {
		await ownAddress(page)
		const user = await signUp(page)
		using db = openE2eDb()
		const now = Date.now()

		for (const video of feedCardFactory.buildList(8)) {
			const channelId = video.channel.id ?? ''
			subscribeTo(user.username, channelId)
			// Already refreshed, so the feed doesn't ask YouTube about it
			db.query('update channels set refreshedAt = ? where id = ?').run(now, channelId)
			db.query(
				'insert into videos (id, channelId, title, duration, views, publishedAt, updatedAt) values (?, ?, ?, 600, 1000, ?, ?)',
			).run(video.id, channelId, video.title, now - 3_600_000, now)
		}

		// The browser picks a size as it always does, but the pixels come from here, not from YouTube.
		await page.route('**/_image?**', async (route) => {
			await route.fulfill({
				contentType: 'image/svg+xml',
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"/>',
			})
		})
	})

	for (const path of ['/', '/feed/subscriptions']) {
		for (const width of [390, 1000, 1300, 1600, 1920]) {
			test(`are never smaller than the card on ${path} at ${width} px`, async ({ page }) => {
				await page.setViewportSize({ width, height: 800 })
				await page.goto(path)
				const { shown, chosen } = await firstThumbnail(page)
				expect(chosen).toBeGreaterThanOrEqual(shown)
			})
		}
	}

	for (const { path, width, expected } of [
		{ path: '/', width: 1920, expected: 480 },
		{ path: '/feed/subscriptions', width: 2560, expected: 640 },
	]) {
		test(`are not much larger than the card on ${path} on a wide screen`, async ({ page }) => {
			await page.setViewportSize({ width, height: 800 })
			await page.goto(path)
			const { chosen } = await firstThumbnail(page)
			expect(chosen).toBe(expected)
		})
	}

	test('are never smaller than the card beside a scrollbar', async ({ page }) => {
		await page.setViewportSize({ width: 1600, height: 800 })
		await page.goto('/')
		await page.addStyleTag({ content: SCROLLBAR })
		const { shown, chosen } = await firstThumbnail(page)
		expect(shown).toBeGreaterThan(480)
		expect(chosen).toBeGreaterThanOrEqual(shown)
	})

	test('are never smaller than the card between a sidebar and a scrollbar', async ({ page }) => {
		await page.setViewportSize({ width: 1860, height: 800 })
		await page.goto('/')
		await openSidebar(page)
		await page.reload()
		await page.addStyleTag({ content: SCROLLBAR })
		const { shown, chosen } = await firstThumbnail(page)
		expect(shown).toBeGreaterThan(480)
		expect(chosen).toBeGreaterThanOrEqual(shown)
	})

	test('are never smaller than the card beside an open sidebar', async ({ page }) => {
		await page.setViewportSize({ width: 1800, height: 800 })
		await page.goto('/')
		await openSidebar(page)
		await page.reload()
		const thumbnail = await firstThumbnail(page)
		expect(thumbnail.shown).toBeGreaterThan(400)
		expect(thumbnail.chosen).toBeGreaterThanOrEqual(thumbnail.shown)
	})
})
