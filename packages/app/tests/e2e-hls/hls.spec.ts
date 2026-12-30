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

test.describe('HLS playback', () => {
	test('a live stream plays, seeks back in its window, pauses and goes live again', async ({
		page,
	}) => {
		await open(page, 'live')
		await expectPlaying(page)

		const started = await read(page)
		expect(started.src).toMatch(/^blob:/u)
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

		await expect
			.poll(async () => {
				const now = await read(page)

				return now.end
			})
			.toBeGreaterThan(paused.end)

		const later = await read(page)
		expect(later.time).toBeCloseTo(paused.time, 1)

		await goLive.click()
		await expect(page.locator('video')).toHaveJSProperty('paused', false)
		await expect(page.getByRole('button', { name: 'Live', exact: true })).toBeVisible()
		await expectPlaying(page)
		await expect(page.getByRole('alert')).toHaveCount(0)
	})

	test('a live stream starts during an ad', async ({ page }) => {
		await open(page, 'cue')
		await expectPlaying(page)
		await expect(page.getByRole('alert')).toHaveCount(0)
	})

	// From Auto: one press picks 720p, two in a row 480p, three 360p.
	for (const [presses, height] of [
		[1, 720],
		[2, 480],
		[3, 360],
	] as const) {
		test(`a live stream plays on after ${presses} quick quality changes`, async ({ page }) => {
			await open(page, 'ladder')
			await expectPlaying(page)
			await page.getByRole('button', { name: 'Settings' }).click()
			const quality = page.getByRole('slider', { name: 'Quality' })
			await quality.focus()

			for (let press = 0; press < presses; press += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- one key press after another
				await page.keyboard.press('ArrowLeft')
			}

			await expect(quality).toHaveAttribute('aria-valuetext', `${height}p`)
			const picked = await read(page)

			// More than the live buffer holds, so it can't be what was loaded before the pick.
			await expect
				.poll(
					async () => {
						const now = await read(page)

						return now.time - picked.time
					},
					{ timeout: 30_000 },
				)
				.toBeGreaterThan(15)

			// Shaka refreshes the playlists of what it plays, and of nothing else.
			const refreshed: string[] = []
			page.on('request', (request) => {
				if (request.url().includes('/video.m3u8')) {
					refreshed.push(new URL(request.url()).search)
				}
			})
			await expect.poll(() => refreshed.length).toBeGreaterThan(1)
			expect(new Set(refreshed)).toEqual(new Set([`?height=${height}`]))
		})
	}

	test('a recorded video plays, seeks and pauses', async ({ page }) => {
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
		await expect(page.getByText(/^Playback failed \(Shaka 1001\)/u)).toBeVisible()
	})
})
