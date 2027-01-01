import { expect, test, type Locator, type Page } from '@playwright/test'

import { register } from './setup/helpers'
import { openWatch } from './setup/youtube-access'

async function read<Name extends 'currentTime' | 'duration'>(video: Locator, name: Name) {
	return video.evaluate((element: HTMLVideoElement, key) => element[key], name)
}

/** The watch page once its video plays, muted off so that M has something to mute. */
async function openPlaying(page: Page): Promise<Locator> {
	await openWatch(page, { playback: true })

	const video = page.locator('video')

	await video.evaluate((element: HTMLVideoElement) => {
		// oxlint-disable-next-line eslint/no-void
		void element.play()
	})
	// oxlint-disable-next-line typescript/promise-function-async
	await expect.poll(() => read(video, 'currentTime'), { timeout: 60_000 }).toBeGreaterThan(0)

	return video
}

test.describe('Keyboard shortcuts', () => {
	test('letter, digit and punctuation keys control the video from anywhere on the page @youtube', async ({
		page,
	}) => {
		test.setTimeout(180_000)

		const video = await openPlaying(page)

		// Space would press the focused button; K doesn't.
		await page.getByRole('button', { name: 'More actions' }).focus()
		await page.keyboard.press('k')
		await expect(video).toHaveJSProperty('paused', true)

		await page.keyboard.press('Home')
		await expect(video).toHaveJSProperty('currentTime', 0)
		await page.keyboard.press('l')
		await expect(video).toHaveJSProperty('currentTime', 10)

		await page.keyboard.press('>')
		await expect(video).toHaveJSProperty('playbackRate', 1.25)
		await expect(page.locator('[data-player-announcement]')).toHaveText('Speed 1.25x')

		await page.keyboard.press('m')
		await expect(video).toHaveJSProperty('muted', true)
		// The keys left the focus alone. Fullscreen comes after: the browser itself drops it there.
		await expect(page.getByRole('button', { name: 'More actions' })).toBeFocused()

		await page.keyboard.press('f')
		await expect(page.locator(':fullscreen')).toHaveCount(1)
		await page.keyboard.press('f')
		await expect(page.locator(':fullscreen')).toHaveCount(0)

		// Last: a far seek can make the player change protocol, which loads the video again.
		await page.keyboard.press('5')
		expect(await read(video, 'currentTime')).toBeCloseTo((await read(video, 'duration')) / 2, 0)
	})

	test('/ focuses the search, where letters are typed, and Esc leaves it @youtube', async ({
		page,
	}) => {
		test.setTimeout(180_000)

		const video = await openPlaying(page)
		const search = page.getByRole('banner').getByRole('combobox', { name: 'Search' })

		// An open list of suggestions would take the first Esc.
		await page.route('**/api/search/suggestions?*', async (route) => {
			await route.fulfill({ json: { query: 'k', suggestions: [] } })
		})
		await page.keyboard.press('/')
		await expect(search).toBeFocused()
		await page.keyboard.press('k')
		await expect(search).toHaveValue('k')
		await expect(video).toHaveJSProperty('paused', false)
		await page.keyboard.press('Escape')
		await expect(search).not.toBeFocused()
	})

	test('the shortcuts dialog takes the keys and gives focus back @youtube', async ({ page }) => {
		test.setTimeout(180_000)

		const video = await openPlaying(page)
		const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
		const actions = page.getByRole('button', { name: 'More actions' })

		await actions.focus()
		await page.keyboard.press('Shift+?')
		await expect(dialog).toBeVisible()
		await expect(dialog.getByRole('listitem').filter({ hasText: 'Mute or unmute' })).toContainText(
			'M',
		)
		await page.keyboard.press('k')
		await expect(video).toHaveJSProperty('paused', false)
		await page.keyboard.press('Escape')
		await expect(dialog).toBeHidden()
		await expect(actions).toBeFocused()

		const settings = page.getByRole('button', { name: 'Settings', exact: true })

		await settings.click()
		await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()
		await expect(dialog).toBeVisible()
		await dialog.getByRole('button', { name: 'Close' }).click()
		await expect(dialog).toBeHidden()
		await expect(settings).toBeFocused()
	})

	test('with the account setting off, K does nothing and Space still plays @youtube', async ({
		page,
	}) => {
		test.setTimeout(180_000)
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': '10.99.0.137' })
		await register(page)
		await page.goto('/account/player')
		await page.getByRole('checkbox', { name: 'Keyboard shortcuts' }).uncheck()
		await page.getByRole('button', { name: 'Save player settings' }).click()
		await expect(page.getByText('Changes saved.')).toBeVisible()

		const video = await openPlaying(page)

		await page.keyboard.press('k')
		await expect(video).toHaveJSProperty('paused', false)
		await page.keyboard.press('Space')
		await expect(video).toHaveJSProperty('paused', true)
		await page.keyboard.press('Space')
		await expect(video).toHaveJSProperty('paused', false)
	})
})
