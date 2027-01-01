import { expect } from '@playwright/test'

import { dearrowVideo } from './setup/dearrow'
import { test } from './setup/offline-watch'
import { openWatch } from './setup/youtube-access'

test.describe('DeArrow title on the watch page', () => {
	test('the heading, the tab and the media controls show it, and the toggle flips to the original and back', async ({
		page,
	}) => {
		await openWatch(page, { id: dearrowVideo.id })

		const heading = page.getByRole('heading', { level: 1 })
		const toggle = page.getByRole('button', { name: 'Show original title' })

		async function expectTitle(title: string) {
			await expect(heading).toHaveText(title)
			await expect(page).toHaveTitle(`${title} · sousvide`)
			await expect
				.poll(async () => page.evaluate(() => navigator.mediaSession.metadata?.title))
				.toBe(title)
		}

		await expectTitle(dearrowVideo.title)
		await expect(toggle).toHaveAttribute('aria-pressed', 'false')

		const original = (await toggle.getAttribute('data-original-title')) ?? ''

		expect(original).not.toBe('')
		expect(original).not.toBe(dearrowVideo.title)

		await toggle.click()
		await expectTitle(original)
		await expect(toggle).toHaveAttribute('aria-pressed', 'true')
		await toggle.click()
		await expectTitle(dearrowVideo.title)
	})
})
