import { expect, test, type Page } from '@playwright/test'

async function read(page: Page) {
	return page.locator('video').evaluate((video: HTMLVideoElement) => {
		const { seekable } = video

		return {
			time: video.currentTime,
			paused: video.paused,
			start: seekable.length > 0 ? seekable.start(0) : 0,
			end: seekable.length > 0 ? seekable.end(seekable.length - 1) : 0,
			src: video.currentSrc,
		}
	})
}

/** Opens `stream` and plays it muted, which browsers allow without a gesture. */
async function open(page: Page, stream: string): Promise<void> {
	await page.request.delete('/lookup')
	await page.addInitScript(() => {
		document.addEventListener(
			'loadstart',
			({ target }) => {
				if (target instanceof HTMLVideoElement) {
					target.muted = true
				}
			},
			true,
		)
	})
	await page.goto(`/?stream=${stream}`)
}

/** Waits until the playhead has moved on by a second from where it is now. */
async function expectPlaying(page: Page): Promise<void> {
	const { time } = await read(page)

	await expect
		.poll(async () => {
			const now = await read(page)

			return now.time - time
		})
		.toBeGreaterThan(1)
}

async function lookups(page: Page): Promise<number> {
	const response = await page.request.get('/lookup')

	return Number(await response.text())
}

test.describe('HLS playback', () => {
	test('a live stream plays, seeks back in its window, pauses and goes live again', async ({
		page,
	}) => {
		await open(page, 'live')
		await expectPlaying(page)

		const started = await read(page)
		expect(started.src).toMatch(/\/live\/master\.m3u8$/u)
		expect(started.end - started.start).toBeGreaterThan(30)
		await expect(page.getByRole('button', { name: 'Live', exact: true })).toBeVisible()

		// Four presses of ten seconds each.
		for (let press = 0; press < 4; press += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- one key press after another
			await page.keyboard.press('j')
		}

		const behind = await read(page)
		expect(behind.time).toBeLessThan(started.time - 30)
		expect(behind.time).toBeGreaterThanOrEqual(behind.start)
		const goLive = page.getByRole('button', { name: 'Go to live' })
		await expect(goLive).toBeVisible()
		await expectPlaying(page)

		await page.keyboard.press('k')
		await expect(page.locator('video')).toHaveJSProperty('paused', true)
		const paused = await read(page)
		await page.waitForTimeout(3000)
		const later = await read(page)
		expect(later.time).toBeCloseTo(paused.time, 1)
		expect(later.end).toBeGreaterThan(paused.end)

		await goLive.click()
		await expect(page.locator('video')).toHaveJSProperty('paused', false)
		await expect(page.getByRole('button', { name: 'Live', exact: true })).toBeVisible()
		await expectPlaying(page)
		await expect(page.getByRole('alert')).toHaveCount(0)
	})

	test('a recorded video plays, seeks and pauses in Shaka', async ({ page }) => {
		await open(page, 'recorded')
		await expectPlaying(page)
		const started = await read(page)
		expect(started.src).toMatch(/^blob:/u)
		await expect(page.locator('video')).toHaveJSProperty('readyState', 4)

		await page.keyboard.press('l')
		await page.keyboard.press('l')
		const forward = await read(page)
		expect(forward.time).toBeGreaterThan(20)
		await expectPlaying(page)
		await page.keyboard.press('k')
		await expect(page.locator('video')).toHaveJSProperty('paused', true)
	})

	test('a live stream that fails to load shows an error', async ({ page }) => {
		await open(page, 'broken')
		await expect(page.getByText(/^Playback failed \(media error \d/u)).toBeVisible()
	})

	test('a live stream in a browser without HLS shows why, and is asked for once @no-hls', async ({
		page,
	}) => {
		// Newer Chromium builds may play HLS themselves.
		await page.addInitScript(() => {
			HTMLMediaElement.prototype.canPlayType = () => ''
		})
		await open(page, 'live')
		await expect(
			page.getByText(
				"This live stream is only available as HLS, which this browser can't play. Try Safari.",
			),
		).toBeVisible()
		await page.waitForTimeout(3000)
		expect(await lookups(page)).toBe(1)
	})
})
