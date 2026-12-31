import { expect, test } from '@playwright/test'

import { feedCardFactory } from '#tests/factories/feed-card'

import { openE2eDb, openSidebar, ownAddress, signUp, subscribeTo } from './setup/helpers'

test.describe('video card thumbnails', () => {
	test.use({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1 })

	test('sizes landscape thumbnails for the desktop grid and its capped width, including a pushed sidebar', async ({
		page,
	}) => {
		await ownAddress(page)
		const user = await signUp(page)
		const videos = feedCardFactory.buildList(8)
		using db = openE2eDb()
		const now = Date.now()

		for (const video of videos) {
			const channelId = video.channel.id ?? ''
			subscribeTo(user.username, channelId)
			db.query(
				'insert into videos (id, channelId, title, duration, views, publishedAt, updatedAt) values (?, ?, ?, 600, 1000, ?, ?)',
			).run(video.id, channelId, video.title, now - 3_600_000, now)
		}

		/* Keep image selection real while serving the pixels locally, without asking YouTube. */
		await page.route('**/_image?**', async (route) => {
			await route.fulfill({
				contentType: 'image/svg+xml',
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"/>',
			})
		})
		await page.goto('/feed/subscriptions')

		const images = page.locator('[data-slot="video-card"] img[data-slot="image"]')
		await expect(images).toHaveCount(8)
		const eager = images.first()
		await expect
			.poll(async () =>
				eager.evaluate((image: HTMLImageElement) =>
					new URL(image.currentSrc).searchParams.get('w'),
				),
			)
			.toBe('320')

		await page.setViewportSize({ width: 1920, height: 800 })
		await expect
			.poll(async () =>
				eager.evaluate((image: HTMLImageElement) =>
					new URL(image.currentSrc).searchParams.get('w'),
				),
			)
			.toBe('480')
		await expect(images.nth(6)).toHaveAttribute('sizes', /^auto,/u)

		await openSidebar(page)
		await page.setViewportSize({ width: 1800, height: 800 })
		await expect
			.poll(async () =>
				eager.evaluate((image: HTMLImageElement) =>
					new URL(image.currentSrc).searchParams.get('w'),
				),
			)
			.toBe('640')
	})
})
