import { expect, test, type Locator, type Page } from '@playwright/test'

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
	// A stream that is held back holds back the page's `load` event too.
	await page.goto(`/?stream=${stream}`, { waitUntil: 'domcontentloaded' })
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

/** Notes the `?height=` of every video playlist the page asks for from now on, and when it did. */
function videoPlaylists(page: Page): { height: string | null; at: number }[] {
	const requests: { height: string | null; at: number }[] = []
	page.on('request', (request) => {
		const { pathname, searchParams } = new URL(request.url())

		if (pathname.endsWith('/video.m3u8')) {
			requests.push({ height: searchParams.get('height'), at: Date.now() })
		}
	})

	return requests
}

/** Opens the settings of the `ladder` stream on its quality, which is on Auto. */
async function openQuality(page: Page): Promise<Locator> {
	await open(page, 'ladder')
	await expectPlaying(page)
	await page.getByRole('button', { name: 'Settings' }).click()
	const quality = page.getByRole('slider', { name: 'Quality' })
	await quality.focus()

	return quality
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

	test('a live stream keeps a seek and a pause made while its refresh is pending', async ({
		page,
	}) => {
		await open(page, 'live&refresh')
		await expectPlaying(page)
		await expect(page.locator('html')).toHaveAttribute('data-lookup', 'waiting')

		// On the element, as picture-in-picture and media keys do: the player's own controls wait for the load.
		await page.locator('video').evaluate((video: HTMLVideoElement) => {
			video.currentTime -= 30
			video.pause()
		})
		await expect(page.locator('video')).toHaveJSProperty('seeking', false)
		const before = await read(page)
		await page.evaluate(() => document.dispatchEvent(new Event('answer')))
		await expect(page.locator('video')).not.toHaveJSProperty('currentSrc', before.src)
		await expect(page.locator('video')).toHaveJSProperty('readyState', 4)
		await expect(page.getByRole('button', { name: 'Go to live' })).toBeVisible()

		const after = await read(page)
		// The window moves on by a segment at a time.
		expect(Math.abs(after.end - after.time - (before.end - before.time))).toBeLessThan(5)
		expect(after.paused).toBe(true)

		await page.keyboard.press('k')
		await expectPlaying(page)
	})

	// No receiver here: WebKit is told it plays to one, so the element loads the stream by itself.
	for (const paused of [false, true]) {
		test(`a stream for a receiver ${paused ? 'stays paused after a pause' : 'plays without one'} before its metadata`, async ({
			page,
			browserName,
		}) => {
			test.skip(browserName !== 'webkit', 'only WebKit has AirPlay')
			await page.addInitScript(() => {
				Object.defineProperty(HTMLMediaElement.prototype, 'webkitCurrentPlaybackTargetIsWireless', {
					value: true,
				})
			})
			await open(page, 'held&airplay')
			const video = page.locator('video')
			await expect(video).toHaveAttribute('src', /\/held\/master\.m3u8$/u)

			if (paused) {
				await page.keyboard.press('k')
				await expect(video).toHaveJSProperty('paused', false)
				await page.keyboard.press('k')
				await expect(video).toHaveJSProperty('paused', true)
			}

			await expect(video).toHaveJSProperty('readyState', 0)
			await page.request.post('/held/release')
			await expect(video).toHaveJSProperty('readyState', 4)
			await expect(video).toHaveJSProperty('paused', paused)

			if (paused) {
				await page.keyboard.press('k')
			}

			await expectPlaying(page)
		})
	}

	test('a live stream starts during an ad', async ({ page }) => {
		await open(page, 'cue')
		await expectPlaying(page)
		// The first can pass on the jump from 0 to the live edge alone.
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
			const quality = await openQuality(page)
			// Right after a refresh, so the next one is not among the requests of the pick.
			await page.waitForRequest(/\/video\.m3u8/u)
			const requests = videoPlaylists(page)
			const pickedAt = Date.now()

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

			// The switch plays from the playlist that was loaded for it.
			const ofPick = requests.filter(
				(request) => request.height === `${height}` && request.at < pickedAt + 1000,
			)

			expect(ofPick).toHaveLength(1)

			// Shaka refreshes the playlists of what it plays, and of nothing else.
			const refreshed = videoPlaylists(page)
			await expect.poll(() => refreshed.length).toBeGreaterThan(1)
			expect(new Set(refreshed.map((request) => request.height))).toEqual(new Set([`${height}`]))
		})
	}

	test('a live stream adapts to every quality again after a manual pick', async ({ page }) => {
		const quality = await openQuality(page)
		const refreshed = videoPlaylists(page)
		await page.keyboard.press('ArrowLeft')
		await expect(quality).toHaveAttribute('aria-valuetext', '720p')
		// The first request loads it for the switch; Shaka asks again only once it plays 720p.
		await expect.poll(() => refreshed.filter(({ height }) => height === '720').length).toBe(2)

		// Auto plays 480p in a player this small, and only 720p has the picked codec string.
		await page.keyboard.press('ArrowRight')
		await expect(quality).toHaveAttribute('aria-valuetext', /^Auto/u)
		await expect.poll(() => refreshed.at(-1)?.height).toBe('480')
		await expectPlaying(page)
	})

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
