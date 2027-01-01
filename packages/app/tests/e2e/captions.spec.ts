import { expect, test as youtubeTest, type Locator, type Page } from '@playwright/test'

import { playerWithCaptions, visibleBox } from './setup/captions'
import { LINES_AT_20_5 } from './setup/offline-captions'
import { test } from './setup/offline-watch'

/** The horizontal centre and the vertical edges of an element on the page. */
async function boxOf(locator: Locator): Promise<{ centre: number; top: number; bottom: number }> {
	const box = await locator.boundingBox()

	expect(box).not.toBeNull()
	// oxlint-disable-next-line typescript/no-non-null-assertion
	const { x, y, width, height } = box!

	return { centre: x + width / 2, top: y, bottom: y + height }
}

async function dragFromBox(
	page: Page,
	box: Awaited<ReturnType<typeof visibleBox>>,
	to: { x: number; y: number },
): Promise<void> {
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
	await page.mouse.down()
	await page.mouse.move(to.x, to.y, { steps: 10 })
	await page.mouse.up()
}

/** Each text track of the video as the browser would draw it: its mode and its cues at this time. */
// oxlint-disable-next-line typescript/promise-function-async
function nativeCaptions(video: Locator): Promise<{ mode: string; lines: string[] }[]> {
	return video.evaluate((element: HTMLVideoElement) =>
		[...element.textTracks].map((track) => ({
			mode: track.mode,
			lines: [...(track.activeCues ?? [])].flatMap((cue) =>
				cue instanceof VTTCue ? cue.text.split('\n') : [],
			),
		})),
	)
}

test.describe('Captions', () => {
	// YouTube's own captions, as it sends them: the one test here that needs it.
	youtubeTest(
		'auto-generated captions are centered boxes that rise above the control bar and drop when it hides @youtube',
		async ({ page }) => {
			test.setTimeout(180_000)

			const { player, video } = await playerWithCaptions(page)

			// The overlay is hidden from assistive technology; `data-controls` says whether the controls are up.
			const stack = player.locator('[data-controls]')
			const lines = stack.locator('span')

			await expect(stack).toHaveAttribute('data-controls', 'true')
			// Auto-generated captions roll: here the line being spoken sits under the one before it.
			await expect(lines).toHaveCount(2, { timeout: 30_000 })

			const picture = await boxOf(video)
			const row = await boxOf(player.getByRole('button', { name: 'Settings' }))
			const older = await boxOf(lines.first())
			const newer = await boxOf(lines.last())

			expect(Math.abs(older.centre - picture.centre)).toBeLessThan(2)
			expect(Math.abs(newer.centre - picture.centre)).toBeLessThan(2)
			// Each line is its own box, the newer one below, clear of the control row.
			expect(older.bottom).toBeLessThanOrEqual(newer.top)
			expect(newer.bottom).toBeLessThanOrEqual(row.top)

			// Playing with the pointer away, the controls hide and the lines come down, short of the edge.
			await page.mouse.move(0, 0)
			await video.evaluate((element: HTMLVideoElement) => {
				// oxlint-disable-next-line eslint/no-void
				void element.play()
			})
			await expect(stack).toHaveAttribute('data-controls', 'false')
			await expect
				// oxlint-disable-next-line typescript/promise-function-async
				.poll(() => boxOf(stack).then((box) => box.bottom))
				.toBeGreaterThan(row.top)
			// oxlint-disable-next-line unicorn/no-await-expression-member
			expect((await boxOf(stack)).bottom).toBeLessThan(picture.bottom)
			await video.evaluate((element: HTMLVideoElement) => {
				element.pause()
			})
		},
	)

	test('C turns captions off and brings back the last track', async ({ page }) => {
		test.setTimeout(180_000)

		const { player } = await playerWithCaptions(page)
		const lines = player.locator('[data-controls] span')

		await expect(lines).not.toHaveCount(0, { timeout: 30_000 })
		await page.keyboard.press('c')
		await expect(lines).toHaveCount(0)
		await page.keyboard.press('c')
		await expect(lines).not.toHaveCount(0, { timeout: 30_000 })
		await expect(player.locator('[data-player-announcement]')).toHaveText(
			'Captions on, English (auto-generated)',
		)
	})

	test('the browser draws the captions instead of the page while it presents the video itself', async ({
		page,
	}) => {
		test.setTimeout(180_000)

		const { player, video } = await playerWithCaptions(page)
		const lines = player.locator('[data-controls] span')

		await expect(lines).toHaveText(LINES_AT_20_5, { timeout: 30_000 })

		const shown = await lines.allTextContents()

		expect(await nativeCaptions(video)).toEqual([])

		// Chromium has no WebKit presentation modes, so the test plays Safari's part: picture-in-picture.
		await video.evaluate((element: HTMLVideoElement) => {
			Object.defineProperty(element, 'webkitPresentationMode', {
				configurable: true,
				value: 'picture-in-picture',
			})
			element.dispatchEvent(new Event('webkitpresentationmodechanged'))
		})
		await expect(lines).toHaveCount(0)
		expect(await nativeCaptions(video)).toEqual([
			{ mode: 'showing', lines: shown.map((line) => line.trim()) },
		])

		await video.evaluate((element: HTMLVideoElement) => {
			Object.defineProperty(element, 'webkitPresentationMode', {
				configurable: true,
				value: 'inline',
			})
			element.dispatchEvent(new Event('webkitpresentationmodechanged'))
		})
		await expect(lines).toHaveCount(2)
		expect(await nativeCaptions(video)).toEqual([{ mode: 'disabled', lines: [] }])
	})

	test('dragging the captions moves them inside the picture without touching playback', async ({
		page,
	}) => {
		test.setTimeout(180_000)
		// Measure the captions at rest as soon as the controls hide.
		await page.emulateMedia({ reducedMotion: 'reduce' })
		// Leave room below the inline player so the watch layout doesn't pillarbox the video.
		await page.setViewportSize({ width: 1280, height: 960 })

		const { player, video } = await playerWithCaptions(page)
		const stack = player.locator('[data-player-captions]')
		const lines = stack.locator('span')

		await expect(stack).toHaveAttribute('data-controls', 'true')
		await expect(lines).toHaveCount(2, { timeout: 30_000 })

		const before = await visibleBox(stack)
		const inlineVideo = await visibleBox(video)

		await dragFromBox(page, before, { x: inlineVideo.x - 100, y: inlineVideo.y - 100 })
		await expect(video).toHaveJSProperty('paused', true)

		const topLeft = await visibleBox(stack)

		expect(topLeft).not.toEqual(before)
		expect(Math.abs(topLeft.x - inlineVideo.x)).toBeLessThanOrEqual(1)
		expect(Math.abs(topLeft.y - inlineVideo.y)).toBeLessThanOrEqual(1)
		expect(topLeft.x + topLeft.width).toBeLessThanOrEqual(inlineVideo.x + inlineVideo.width + 1)
		expect(topLeft.y + topLeft.height).toBeLessThanOrEqual(inlineVideo.y + inlineVideo.height + 1)

		await stack.click()
		await expect(video).toHaveJSProperty('paused', true)
		expect(await visibleBox(stack)).toEqual(topLeft)

		await test.step('Clamp to the bottom-right of the letterboxed picture in fullscreen', async () => {
			await page.setViewportSize({ width: 1280, height: 800 })

			const enterFullscreen = player.getByRole('button', { name: 'Fullscreen', exact: true })
			const exitFullscreen = player.getByRole('button', { name: 'Exit fullscreen' })

			await enterFullscreen.click()
			await expect(page.locator(':fullscreen')).toHaveCount(1)
			await expect(exitFullscreen).toBeVisible()

			const fullscreenVideo = await visibleBox(video)

			const ratio = await video.evaluate(
				(element: HTMLVideoElement) => element.videoWidth / element.videoHeight,
			)

			const pictureHeight = fullscreenVideo.width / ratio
			const barHeight = (fullscreenVideo.height - pictureHeight) / 2
			const pictureBottom = fullscreenVideo.y + barHeight + pictureHeight
			const pictureRight = fullscreenVideo.x + fullscreenVideo.width

			// The video must have a bottom letterbox bar for this drag to exercise the picture boundary.
			expect(barHeight).toBeGreaterThan(1)
			await dragFromBox(page, await visibleBox(stack), {
				x: pictureRight + 100,
				y: fullscreenVideo.y + fullscreenVideo.height + 100,
			})
			await expect(video).toHaveJSProperty('paused', true)

			await page.mouse.move(0, 0)
			await video.evaluate(async (element: HTMLVideoElement) => element.play())
			await expect(stack).toHaveAttribute('data-controls', 'false')
			await expect(lines.first()).toBeVisible()

			// Pausing shows the controls again, so read the bounds while they are hidden.
			const bottomRight = await visibleBox(stack)

			await video.evaluate((element: HTMLVideoElement) => {
				element.pause()
			})
			expect(bottomRight.y).toBeGreaterThan(fullscreenVideo.y + fullscreenVideo.height / 2)
			expect(bottomRight.y + bottomRight.height).toBeLessThanOrEqual(pictureBottom + 1)
			expect(Math.abs(bottomRight.x + bottomRight.width - pictureRight)).toBeLessThanOrEqual(1)

			// Headless Chromium leaves native fullscreen active on synthetic Escape.
			await exitFullscreen.click()
			await expect(page.locator(':fullscreen')).toHaveCount(0)
		})
	})

	test.describe('on a phone', () => {
		// Touch lifts the captions higher.
		test.use({ viewport: { width: 375, height: 667 }, hasTouch: true })

		test('every row of long words fits a portrait picture on a phone while the controls are up', async ({
			page,
		}) => {
			test.setTimeout(180_000)

			// The picture takes its shape from these, so the test needs no portrait video.
			await page.addInitScript(() => {
				Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { get: () => 1080 })
				Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { get: () => 1920 })
			})
			await page.route('**/api/watch/*/transcript**', async (route) => {
				const track = { languageCode: 'en', name: 'English (auto-generated)', kind: 'asr' }

				const cues = [
					'something wonderful happened yes',
					'everybody remembers yesterday evening',
				].map((text) => ({ startMs: 0, durationMs: 3_600_000, text }))

				await route.fulfill({ json: { tracks: [track], track, cues } })
			})

			const { player } = await playerWithCaptions(page)
			const stack = player.locator('[data-player-captions]')

			await expect(stack).toHaveAttribute('data-controls', 'true')
			await expect(stack.locator('span')).toHaveCount(2)
			await expect(stack).toHaveCSS('font-size', '15px')

			const picture = await visibleBox(stack.locator('..'))
			const captions = await visibleBox(stack)

			expect(picture.width).toBeLessThan(120)
			expect(captions.y).toBeGreaterThanOrEqual(picture.y)
		})
	})

	test('the caption style survives a reload and leaves the captions draggable', async ({
		page,
	}) => {
		test.setTimeout(240_000)
		// Narrow enough for a line at 200% to need wrapping, and wide enough for the full 200%.
		await page.setViewportSize({ width: 480, height: 844 })
		const { player, video } = await playerWithCaptions(page)
		const stack = player.locator('[data-player-captions]')
		const line = stack.locator('span').first()

		async function expectStyled() {
			await expect(line).toHaveCSS('font-size', '30px')
			await expect(line).toHaveCSS('color', /^oklch\(0\.905/u)
			await expect(line).toHaveCSS('background-color', /[,/] 0\)$/u)
			await expect(line).not.toHaveCSS('-webkit-text-stroke-width', '0px')
		}

		await player.getByRole('button', { name: 'Settings' }).click()
		await page.getByRole('menuitem', { name: /^Captions/u }).click()
		await page.getByRole('menuitem', { name: 'Caption style' }).click()
		await page.getByRole('slider', { name: 'Text size' }).press('End')
		await page.getByText('Cyan', { exact: true }).click()
		await page.getByRole('slider', { name: 'Background opacity' }).press('Home')
		await expectStyled()
		// Loads the page again.
		await playerWithCaptions(page)
		await expectStyled()
		const picture = await visibleBox(video)
		await dragFromBox(page, await visibleBox(stack), { x: picture.x - 100, y: picture.y - 100 })
		const dragged = await visibleBox(stack)
		expect(Math.hypot(dragged.x - picture.x, dragged.y - picture.y)).toBeLessThanOrEqual(1)
		expect(dragged.width).toBeLessThanOrEqual(picture.width)
	})
})
