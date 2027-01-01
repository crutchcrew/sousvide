import { expect, type Locator, type Page } from '@playwright/test'

import { videoId } from './setup/helpers'
import { test } from './setup/offline-watch'
import { openWatch, reachWatch } from './setup/youtube-access'

/** Seeks to the last seconds and plays, so the video ends by itself. */
async function playToTheEnd(video: Locator) {
	await video.evaluate((element: HTMLVideoElement) => {
		element.muted = true
		element.currentTime = element.duration - 2
		// oxlint-disable-next-line eslint/no-void
		void element.play()
	})
	await expect
		// oxlint-disable-next-line typescript/promise-function-async
		.poll(() => video.evaluate((element: HTMLVideoElement) => element.ended), { timeout: 60_000 })
		.toBe(true)
}

/** The page's own video plays though nobody pressed play, and not from where the last one ended. */
async function expectPlayingByItself(page: Page, title: string) {
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
	await expect
		.poll(async () =>
			page.locator('video').evaluate((element: HTMLVideoElement) => {
				const { currentTime, duration, paused } = element

				return !paused && currentTime > 1 && currentTime < duration / 2
			}),
		)
		.toBe(true)
}

test.describe('Autoplay', () => {
	test('the switch plays the top related video after the countdown', async ({ page }) => {
		test.setTimeout(240_000)
		await openWatch(page, { playback: true })

		const player = page.getByRole('region').filter({ has: page.locator('video') })
		const video = player.locator('video')
		const autoplay = player.getByRole('button', { name: 'Autoplay' })
		const card = page.getByRole('complementary', { name: 'Up next' })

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

		// Off, a guest's default: the video ends and nothing is offered, past the 5 s a countdown takes.
		await expect(autoplay).toHaveAttribute('aria-pressed', 'false')
		await playToTheEnd(video)
		// oxlint-disable-next-line playwright/no-wait-for-timeout
		await page.waitForTimeout(7000)
		await expect(card).toBeHidden()
		await expect(page).toHaveURL(new RegExp(`v=${videoId}$`, 'u'))

		// On: the card offers a related video, in sight, and Cancel keeps the viewer here.
		await autoplay.click()
		await expect(autoplay).toHaveAttribute('aria-pressed', 'true')
		await playToTheEnd(video)
		await expect(card).toBeInViewport()
		await expect(card.getByRole('status')).toContainText('Playing in')
		await card.getByRole('button', { name: 'Cancel' }).click()
		await expect(card).toBeHidden()
		// oxlint-disable-next-line playwright/no-wait-for-timeout
		await page.waitForTimeout(7000)
		await expect(page).toHaveURL(new RegExp(`v=${videoId}$`, 'u'))

		// Left to run, the countdown opens the video the card named.
		await playToTheEnd(video)
		await expect(card).toBeInViewport()
		const offered = await card.filter({ hasText: 'Lesson 1' }).locator('img').getAttribute('src')
		const offeredId = offered?.split('/')[2]

		expect(offeredId).toMatch(/^[\w-]{11}$/u)
		expect(offeredId).not.toBe(videoId)
		await reachWatch(
			page,
			async () => {
				await Promise.all([
					expect(page).toHaveURL(new RegExp(`/watch\\?v=${offeredId}$`, 'u'), { timeout: 20_000 }),
					// Every video has the same stream here: only the request tells which one plays.
					page.waitForResponse(new RegExp(`/api/watch/${offeredId}\\?parts=playback`, 'u'), {
						timeout: 20_000,
					}),
				])
			},
			{ playback: true },
		)
		await expectPlayingByItself(page, 'Lesson 1')
	})
})
