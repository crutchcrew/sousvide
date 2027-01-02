import { test } from '@playwright/test'

import { playMedia } from './youtube-access'

test.describe('YouTube media', () => {
	test('the video YouTube granted plays', async ({ page }) => {
		// The page, its playback answer and the media each have a limit of their own.
		test.setTimeout(150_000)
		await playMedia(page)
	})
})
