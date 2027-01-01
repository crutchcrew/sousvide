import { expect, type Locator, type Page } from '@playwright/test'

import { openWatch } from './youtube-access'

/*
 * The player with the video started, paused (so its controls stay up) and captions on. It stops at
 * 20.5 s, inside a line: on the boundary between two, Chromium counts the cue that just ended as active.
 */
export async function playerWithCaptions(page: Page): Promise<{ player: Locator; video: Locator }> {
	await openWatch(page, { playback: true })

	const player = page.getByRole('region').filter({ has: page.locator('video') })
	const video = player.locator('video')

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
	await video.evaluate((element: HTMLVideoElement) => {
		element.pause()
	})
	await player.getByRole('button', { name: 'Settings' }).click()
	await page.getByRole('menuitem', { name: /^Captions/u }).click()
	await page.getByRole('menuitemradio', { name: 'English (auto-generated)' }).click()
	await video.evaluate((element: HTMLVideoElement) => {
		element.currentTime = 20.5
	})

	return { player, video }
}

export async function visibleBox(
	locator: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
	const box = await locator.boundingBox()

	if (box === null) {
		throw new Error(`No visible box for ${locator.toString()}`)
	}

	return box
}
