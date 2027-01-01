import { expect, test } from '@playwright/test'

import { register, videoId } from './setup/helpers'
import { openWatch, reachWatch } from './setup/youtube-access'

test.describe('YouTube playback', () => {
	// oxlint-disable-next-line eslint/max-statements
	test('search, watch, subscribe, like and record playback history @youtube', async ({ page }) => {
		test.setTimeout(180_000)
		await register(page)
		const search = await page.goto('/search?q=computer')
		expect(search?.ok()).toBe(true)
		await expect(page.locator('a[href^="/watch?v="]').first()).toBeVisible()

		// Install the observer before navigating: history is sent once, on the first playing event.
		const historyResponse = page.waitForResponse(
			(response) =>
				response.url().endsWith(`/api/watch/${videoId}`) &&
				response.request().method() === 'PATCH' &&
				response.request().postData()?.includes('"played":true') === true,
		)

		await openWatch(page, { playback: true })
		const video = page.locator('video')
		await expect(video).toBeVisible()
		await video.evaluate((element: HTMLVideoElement) => {
			element.muted = true
			// oxlint-disable-next-line eslint/no-void
			void element.play()
		})
		await expect
			// oxlint-disable-next-line typescript/promise-function-async
			.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), {
				timeout: 60_000,
			})
			.toBeGreaterThan(0)
		const history = await historyResponse
		expect(history.ok()).toBe(true)
		expect(await history.json()).toMatchObject({ viewer: { playlists: ['HL'] }, skipped: [] })

		// SABR streams stop near 60 s without a working PO token, so seek past it and keep playing
		await video.evaluate((element: HTMLVideoElement) => {
			element.currentTime = 70
		})
		await expect
			// oxlint-disable-next-line typescript/promise-function-async
			.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), {
				timeout: 60_000,
			})
			.toBeGreaterThan(72)

		const like = page.locator('button:has(svg.lucide-thumbs-up)')

		const likedResponse = page.waitForResponse(
			(response) =>
				response.url().endsWith(`/api/watch/${videoId}`) &&
				response.request().method() === 'PATCH' &&
				response.request().postData()?.includes('"rating":1') === true,
		)

		await like.click()
		// oxlint-disable-next-line unicorn/no-await-expression-member
		expect((await likedResponse).ok()).toBe(true)
		await expect(like).toHaveAttribute('aria-pressed', 'true')
		await reachWatch(page, async () => page.reload(), { playback: false })
		await expect(page.locator('button:has(svg.lucide-thumbs-up)')).toHaveAttribute(
			'aria-pressed',
			'true',
		)

		// The channel row links to `/@handle`, or to `/channel/<id>` when the handle lookup missed its budget.
		const channelHref = await page
			.getByRole('main')
			.getByRole('link')
			.and(page.locator('[href^="/@"], [href^="/channel/"]'))
			.first()
			.getAttribute('href')

		expect(channelHref).toBeTruthy()
		// oxlint-disable-next-line typescript/no-non-null-assertion
		await page.goto(channelHref!)

		const subscribedResponse = page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname.startsWith('/api/subscriptions/') &&
				response.request().method() === 'PUT',
		)

		await page.getByRole('button', { name: 'Subscribe', exact: true }).click()
		// oxlint-disable-next-line unicorn/no-await-expression-member
		expect((await subscribedResponse).ok()).toBe(true)
		await expect(page.getByRole('button', { name: 'Subscribed', exact: true })).toBeVisible()
		await page.reload()
		await expect(page.getByRole('button', { name: 'Subscribed', exact: true })).toBeVisible()
		await page.goto('/feed/history')
		await expect(page.locator(`a[href="/watch?v=${videoId}"]`).first()).toBeVisible()
	})
})
