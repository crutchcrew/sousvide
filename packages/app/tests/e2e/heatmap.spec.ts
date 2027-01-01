import { expect, test, type Page } from '@playwright/test'

import { videoId } from './setup/helpers'
import { openWatch } from './setup/youtube-access'

/** Waits until the seek bar knows the video, and answers its box. */
async function seekBar(page: Page) {
	const slider = page.getByRole('slider', { name: 'Seek' })

	await expect(slider).toBeEnabled({ timeout: 60_000 })
	await expect(slider).not.toHaveAttribute('max', '0', { timeout: 60_000 })

	const box = await slider.boundingBox()

	if (box === null) {
		throw new Error('no seek bar')
	}

	return box
}

test.describe('Most replayed graph', () => {
	test('shows over the hovered seek bar and names the peak @youtube', async ({ page }) => {
		test.setTimeout(120_000)

		await openWatch(page, { playback: true })

		const response = await page.request.get(`/api/watch/${videoId}?parts=video`)

		// SAFETY: our own route answers this document, and the fixed video has a graph.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
		const { video } = (await response.json()) as {
			video: { lengthSeconds: number; heatmap: { peak: { start: number; end: number } } }
		}

		const { peak } = video.heatmap

		const { x, y, width, height } = await seekBar(page)
		const graph = page.locator('[data-player-heatmap]')

		await expect(graph).toBeAttached()
		await expect(graph).toBeHidden()

		await page.mouse.move(
			x + (width * (peak.start + peak.end)) / 2 / video.lengthSeconds,
			y + height / 2,
		)

		await expect(graph).toBeVisible()
		await expect(page.getByText('Most replayed', { exact: true })).toBeVisible()
	})
})
