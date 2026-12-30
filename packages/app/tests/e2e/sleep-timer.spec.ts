import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'

import { playBlack } from './setup/black-stream'
import { startSleepTimerInstance } from './setup/sleep-timer'
import { FIRST_VIDEO, LIVE_VIDEO, PLAYLIST, SECOND_VIDEO } from './setup/sleep-timer-videos'

/** Waits until the video plays by itself. */
async function expectPlaying(video: Locator): Promise<void> {
	await expect
		.poll(async () =>
			video.evaluate((element: HTMLVideoElement) => !element.paused && element.currentTime > 0),
		)
		.toBe(true)
}

/** Has the playing video run into its end. */
async function playToTheEnd(video: Locator): Promise<void> {
	await video.evaluate((element: HTMLVideoElement) => {
		element.currentTime = element.duration - 1
	})
}

/** Opens the settings. The controls hide over a playing video, and only a pointer that moves brings them back. */
async function openSettings(page: Page): Promise<void> {
	await page.mouse.move(200, 200)
	await page.mouse.move(210, 210)
	await page.getByRole('button', { name: 'Settings', exact: true }).click()
}

async function openSleepTimer(page: Page): Promise<void> {
	await openSettings(page)
	await page.getByRole('menuitem', { name: /^Sleep timer/u }).click()
}

async function pick(page: Page, option: string): Promise<void> {
	await openSleepTimer(page)
	await page.getByRole('menuitemradio', { name: option, exact: true }).click()
}

/** Closes the settings, and waits until they are gone: a click on their button meanwhile is lost. */
async function closeSettings(page: Page): Promise<void> {
	await page.keyboard.press('Escape')
	await expect(page.getByRole('menuitem', { name: /^Sleep timer/u })).toBeHidden()
}

/** The settings row says `hint`. */
async function expectHint(page: Page, hint: RegExp): Promise<void> {
	await openSettings(page)
	await expect(page.getByRole('menuitem', { name: /^Sleep timer/u })).toContainText(hint)
	await closeSettings(page)
}

test.describe('Sleep timer', () => {
	let instance: Awaited<ReturnType<typeof startSleepTimerInstance>>

	let context: BrowserContext

	let page: Page

	let video: Locator

	let notice: Locator

	let card: Locator

	test.beforeAll(async () => {
		instance = await startSleepTimerInstance()
	})

	test.afterAll(async () => {
		await instance.stop()
	})

	test.beforeEach(async ({ browser }) => {
		context = await browser.newContext({ baseURL: instance.baseURL })
		// The server would ask YouTube for these itself, past the preload.
		await context.route(/\/(?:img|vi|ggpht)\//u, async (route) => route.abort())
		await context.route(/^(?!http:\/\/127\.0\.0\.1:)/u, async (route) => route.abort())
		await playBlack(context, instance.baseURL)
		page = await context.newPage()
		await page.clock.install()
		video = page.locator('video')
		notice = page.getByText('Sleep timer ended')
		card = page.getByRole('complementary', { name: 'Up next' })
	})

	test.afterEach(async () => {
		await context.close()
	})

	test('10 min pauses the video wherever it is, and playing on just plays', async () => {
		await page.goto(`/watch?v=${FIRST_VIDEO}&list=${PLAYLIST}`)
		await expectPlaying(video)
		await pick(page, '10 min')
		await expectHint(page, /10 min/u)

		await page.clock.fastForward('09:30')
		await expectHint(page, /1 min/u)
		await expect(video).toHaveJSProperty('paused', false)

		await page.clock.fastForward('00:30')
		await expect(video).toHaveJSProperty('paused', true)
		await expect(video).toHaveJSProperty('ended', false)
		await expect(video).toHaveJSProperty('volume', 1)
		await expect(notice).toBeVisible()
		await expectHint(page, /Off/u)

		// A stop on the last moment of the video comes just before its end.
		await video.dispatchEvent('ended')
		await page.clock.runFor('00:10')
		await expect(card).toBeHidden()
		await expect(page).toHaveURL(new RegExp(`v=${FIRST_VIDEO}`, 'u'))

		await page.keyboard.press('Space')
		await page.clock.fastForward('10:00')
		await expectPlaying(video)
		await expect(notice).toBeHidden()
	})

	test('survives the advance to the next playlist item', async () => {
		await page.goto(`/watch?v=${FIRST_VIDEO}&list=${PLAYLIST}`)
		await expectPlaying(video)
		await pick(page, '10 min')
		await playToTheEnd(video)
		await expect(card).toBeVisible()
		// On a busy machine the browser can stand still for ten seconds as the pages swap, with or without a timer.
		await expect(page).toHaveURL(new RegExp(`v=${SECOND_VIDEO}`, 'u'), { timeout: 40_000 })
		await expectPlaying(video)
		await expectHint(page, /10 min/u)

		await page.clock.fastForward('10:00')
		await expect(video).toHaveJSProperty('paused', true)
		await expect(notice).toBeVisible()
	})

	test('a timed stop during the countdown cancels it', async () => {
		await page.goto(`/watch?v=${FIRST_VIDEO}&list=${PLAYLIST}`)
		await expectPlaying(video)
		await pick(page, '10 min')
		await playToTheEnd(video)
		await expect(card).toBeVisible()

		await page.clock.fastForward('10:00')
		await expect(card).toBeHidden()
		await expect(notice).toBeVisible()
		await page.clock.runFor('00:10')
		await expect(page).toHaveURL(new RegExp(`v=${FIRST_VIDEO}`, 'u'))
	})

	test('End of video picked during the countdown cancels it', async () => {
		await page.goto(`/watch?v=${FIRST_VIDEO}&list=${PLAYLIST}`)
		await expectPlaying(video)
		// Open already, so the pick fits in the five seconds.
		await openSleepTimer(page)
		await playToTheEnd(video)
		await expect(card).toBeVisible()
		await page.getByRole('menuitemradio', { name: 'End of video', exact: true }).click()

		await expect(card).toBeHidden()
		await expect(notice).toBeVisible()
		await page.clock.runFor('00:10')
		await expect(page).toHaveURL(new RegExp(`v=${FIRST_VIDEO}`, 'u'))
		await expectHint(page, /Off/u)
	})

	test('End of video picked during the countdown cancels it at once while a switch loads', async () => {
		await playBlack(context, instance.baseURL, ['dash', 'hls'])
		await page.goto(`/watch?v=${FIRST_VIDEO}&list=${PLAYLIST}`)
		await expectPlaying(video)

		// The switch waits for its lookup, so the old stream runs into its end meanwhile.
		const lookup = Promise.withResolvers<boolean>()
		await page.route(/\/api\/watch\/[^/]+\?parts=playback/u, async (route) => {
			await lookup.promise
			await route.fallback()
		})
		await openSettings(page)
		await page.getByRole('menuitem', { name: /^Stream/u }).click()
		await page.getByRole('menuitemradio', { name: 'HLS', exact: true }).click()
		await closeSettings(page)

		await openSleepTimer(page)
		await playToTheEnd(video)
		await expect(card).toBeVisible()
		await page.getByRole('menuitemradio', { name: 'End of video', exact: true }).click()
		await expect(card).toBeHidden({ timeout: 1000 })
		await page.clock.runFor('00:10')
		await expect(page).toHaveURL(new RegExp(`v=${FIRST_VIDEO}`, 'u'))

		// The new stream plays the last moments again, and is stopped.
		lookup.resolve(true)
		await expect(notice).toBeVisible()
		await expect(video).toHaveJSProperty('paused', true)
		await expect(page).toHaveURL(new RegExp(`v=${FIRST_VIDEO}`, 'u'))
	})

	test('End of video stops a looping video in a playlist, with no countdown', async () => {
		await page.goto(`/watch?v=${FIRST_VIDEO}&list=${PLAYLIST}`)
		await expectPlaying(video)
		await openSettings(page)
		await page.getByRole('menuitemcheckbox', { name: 'Loop' }).click()
		await closeSettings(page)
		await pick(page, 'End of video')
		await expectHint(page, /End of video/u)
		await playToTheEnd(video)

		await expect(notice).toBeVisible()
		await expect(video).toHaveJSProperty('paused', true)
		await expect(card).toBeHidden()
		await page.clock.runFor('00:10')
		await expect(card).toBeHidden()
		await expect(video).toHaveJSProperty('paused', true)
		await expect(page).toHaveURL(new RegExp(`v=${FIRST_VIDEO}`, 'u'))

		// The loop is on again for whoever plays on.
		await page.keyboard.press('Space')
		await expect
			.poll(async () => video.evaluate((element: HTMLVideoElement) => element.currentTime))
			.toBeLessThan(60)
		await expectPlaying(video)
	})

	test('a live stream that failed to load stays stopped for good', async () => {
		let lookups = 0

		await page.route(/\/api\/watch\/[^/]+\?parts=playback/u, async (route) => {
			lookups += 1

			// Only the first manifest is refused: another lookup would get the black stream, and play it.
			if (lookups > 1) {
				await route.fallback()

				return
			}

			const expires = Math.floor(Date.now() / 1000) + 6 * 60 * 60

			await route.fulfill({
				json: {
					playback: {
						videoId: LIVE_VIDEO,
						mode: 'live',
						protocol: 'dash',
						sources: ['dash'],
						manifest: {
							kind: 'url',
							url: `https://manifest.googlevideo.com/api/manifest/dash/expire/${expires}/id/live/`,
							format: 'dash',
						},
						durationSecs: null,
						live: null,
						drm: null,
						airplay: null,
						sabr: null,
						poToken: null,
						poTokenMinted: false,
						progressive: null,
					},
					segments: [],
					pending: [],
					errors: {},
				},
			})
		})
		await page.route('**/player/proxy/api/manifest/**', async (route) =>
			route.fulfill({ status: 404 }),
		)
		await page.goto(`/watch?v=${LIVE_VIDEO}`)
		await expect(page.getByText(/^Playback failed/u)).toBeVisible()
		await pick(page, '10 min')
		await closeSettings(page)
		await page.clock.fastForward('10:00')
		await expect(notice).toBeVisible()

		// Past the time a stream that plays gets fresh URLs.
		await page.clock.fastForward('06:00:00')
		await page.clock.runFor('00:10')
		await expect(video).toHaveJSProperty('paused', true)
		expect(lookups).toBe(1)
	})

	test('a live stream has no End of video option', async () => {
		// The black stream isn't live: without it, the player goes by what the page says of the video.
		await page.route(/\/api\/watch\/[^/]+\?parts=playback/u, async (route) => route.abort())
		await page.goto(`/watch?v=${LIVE_VIDEO}`)
		await openSleepTimer(page)
		await expect(page.getByRole('menuitemradio', { name: '60 min' })).toBeVisible()
		await expect(page.getByRole('menuitemradio', { name: 'End of video' })).toHaveCount(0)
	})
})
