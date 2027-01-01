import { file } from 'bun'

import { expect, test, type Locator, type Page } from '@playwright/test'

import { videoId } from './setup/helpers'
import { openWatch } from './setup/youtube-access'

const track = { languageCode: 'en', name: 'English', kind: '' }

/* Ten lines, ten seconds apart, so a line's timestamp says which one it is. */
const cues = [
	'so today we are going to talk about machine',
	'learning and how neural networks actually work',
	'first I want to thank our sponsor',
	"you'll receive an email once the café opens",
	'the cat sat on the mat for a while',
	'she said that the car was parked outside',
	'what is the difference between these two',
	'and here is the part about training',
	'a quick recap of everything so far',
	'thanks for watching and see you next time',
].map((text, index) => ({ startMs: index * 10_000, durationMs: 10_000, text }))

/*
 * The watch page with its transcript answered here, so the lines don't depend on YouTube's captions.
 * The page itself still comes from YouTube, hence `@youtube`.
 */
async function openTranscript(page: Page): Promise<{ dialog: Locator; video: Locator }> {
	await page.route('**/api/watch/*/transcript**', async (route) => {
		await route.fulfill({ json: { tracks: [track], track, cues } })
	})
	await openWatch(page, { playback: true })

	const video = page
		.getByRole('region')
		.filter({ has: page.locator('video') })
		.locator('video')

	await expect
		// oxlint-disable-next-line typescript/promise-function-async
		.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState), {
			timeout: 60_000,
		})
		.toBeGreaterThan(0)
	await page.getByRole('button', { name: 'More actions' }).click()
	await page.getByRole('menuitem', { name: 'Show transcript' }).click()

	const dialog = page.getByRole('dialog', { name: 'Transcript' })

	await expect(dialog.getByRole('listitem')).toHaveCount(cues.length)

	return { dialog, video }
}

test.describe('Transcript', () => {
	test('the search loads on first focus and forgives typos @youtube', async ({ page }) => {
		const chunks: string[] = []

		page.on('request', (request) => {
			if (request.url().includes('transcript-search')) {
				chunks.push(request.url())
			}
		})

		const { dialog } = await openTranscript(page)
		const search = dialog.getByRole('searchbox', { name: 'Search the transcript' })

		expect(chunks).toEqual([])

		await search.fill('recieve')

		await expect(dialog.getByRole('listitem')).toHaveCount(1)
		await expect(dialog.getByRole('listitem')).toContainText("you'll receive an email")
		await expect(dialog.locator('mark')).toHaveText('receive')
		await expect(dialog.getByRole('status')).toHaveText(`1 of ${cues.length} lines`)
		expect(chunks).toHaveLength(1)

		await search.fill('networks neural')

		await expect(dialog.getByRole('listitem')).toContainText('neural networks')
		await search.fill('cafe')

		await expect(dialog.locator('mark')).toHaveText('café')
		await search.fill('zebra')

		await expect(dialog.getByRole('listitem')).toHaveCount(0)
		await expect(dialog.getByRole('status')).toHaveText('No lines match')

		// The first Esc empties the field, the second closes the dialog.
		await search.press('Escape')

		await expect(search).toHaveValue('')
		await expect(dialog.getByRole('listitem')).toHaveCount(cues.length)
		await search.press('Escape')

		await expect(dialog).toBeHidden()
	})

	test('a timestamp closes the dialog and seeks the video there @youtube', async ({ page }) => {
		const { dialog, video } = await openTranscript(page)

		await expect(dialog.getByRole('link', { name: 'Seek to 0:30' })).toHaveAttribute(
			'href',
			`/watch?v=${videoId}&t=30`,
		)
		await dialog.getByRole('link', { name: 'Seek to 0:30' }).click()

		await expect(dialog).toBeHidden()
		await expect
			// oxlint-disable-next-line typescript/promise-function-async
			.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
			.toBeGreaterThanOrEqual(30)
		await expect(page).toHaveURL(`/watch?v=${videoId}`)
	})

	for (const [item, extension, first] of [
		['WebVTT (.vtt)', 'vtt', 'WEBVTT'],
		['SubRip (.srt)', 'srt', '1'],
		['Plain text (.txt)', 'txt', cues[0]?.text ?? ''],
	] as const) {
		test(`Download saves the track as ${item} @youtube`, async ({ page }) => {
			const { dialog } = await openTranscript(page)

			await dialog.getByRole('button', { name: 'Download' }).click()

			const saved = page.waitForEvent('download')

			await page.getByRole('menuitem', { name: item }).click()

			const download = await saved
			const body = await file(await download.path()).text()

			// Named after the video's title, not its id.
			expect(download.suggestedFilename()).toMatch(
				new RegExp(String.raw`^.+ \[en\]\.${extension}$`, 'u'),
			)
			expect(download.suggestedFilename()).not.toContain(videoId)
			expect(body.split('\n')[0]).toBe(first)
			expect(body.split('\n').filter((line) => line.includes(' --> '))).toHaveLength(
				extension === 'txt' ? 0 : cues.length,
			)
		})
	}
})
