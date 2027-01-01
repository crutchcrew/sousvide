import { test } from '@playwright/test'

import { openWatch } from './youtube-access'

test.describe('YouTube access', () => {
	test('YouTube lets this machine play a video', async ({ page }) => {
		await openWatch(page, { playback: true })
	})
})
