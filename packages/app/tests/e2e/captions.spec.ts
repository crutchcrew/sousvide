import { expect, test, type Locator, type Page } from '@playwright/test'

import { videoId } from './setup/helpers'

/** The horizontal centre and the vertical edges of an element on the page. */
async function boxOf(locator: Locator): Promise<{ centre: number; top: number; bottom: number }> {
	const box = await locator.boundingBox()

	expect(box).not.toBeNull()
	// oxlint-disable-next-line typescript/no-non-null-assertion
	const { x, y, width, height } = box!

	return { centre: x + width / 2, top: y, bottom: y + height }
}

/*
 * The player with the video started, paused (so its controls stay up) and captions on. It stops at
 * 20.5 s, inside a line: on the boundary between two, Chromium counts the cue that just ended as active.
 */
async function playerWithCaptions(page: Page): Promise<{ player: Locator; video: Locator }> {
	await page.goto(`/watch?v=${videoId}`)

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
	test('auto-generated captions are centered boxes that rise above the control bar and drop when it hides @youtube', async ({
		page,
	}) => {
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
	})

	test('the browser draws the captions instead of the page while it presents the video itself @youtube', async ({
		page,
	}) => {
		test.setTimeout(180_000)

		const { player, video } = await playerWithCaptions(page)
		const lines = player.locator('[data-controls] span')

		await expect(lines).toHaveCount(2, { timeout: 30_000 })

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
})
