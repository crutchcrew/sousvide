import { file, write } from 'bun'

import { expect, test } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

const CHANNEL = `UC${'a'.repeat(22)}`

const EXPORT = JSON.stringify({
	subscriptions: [CHANNEL],
	playlists: [{ title: 'Kept', videos: ['abcdefghijk'] }],
	watch_history: ['lmnopqrstuv'],
})

test.describe('file-first import', () => {
	// Registration is limited to three per address, so each test registers from its own one.
	test.beforeEach(async ({ page }) => {
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('reads a file first, offers only what it holds, and saves only the chosen kinds', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')

		// One drop area, no source picker.
		await expect(page.getByText('Drop your export file here')).toBeVisible()
		await expect(page.getByRole('tab')).toHaveCount(0)

		// Takeout's defaults don't import, so the steps for an export that does sit beside the drop area.
		await expect(page.getByText(/choose JSON as the history format/u)).toBeVisible()
		await expect(page.getByRole('link', { name: 'takeout.google.com' })).toHaveAttribute(
			'href',
			'https://takeout.google.com',
		)

		const exported = test.info().outputPath('export.json')
		await write(exported, EXPORT)
		await page.locator('input[type="file"]').setInputFiles(exported)
		await expect(page.getByText(/^Invidious export · /u)).toBeVisible()
		await expect(page.getByText('Choose what to import')).toBeVisible()
		await expect(page.getByText('1 channel', { exact: true })).toBeVisible()
		await expect(page.getByText('1 playlist', { exact: true })).toBeVisible()
		await expect(page.getByText('1 video', { exact: true })).toBeVisible()

		// Subscriptions would warm feeds from YouTube, which this offline suite must not reach.
		await page.getByRole('checkbox', { name: /Subscriptions/u }).uncheck()
		await page.getByRole('checkbox', { name: /Watch history/u }).uncheck()
		await page.getByRole('button', { name: 'Import selected' }).click()
		await expect(page.getByText('Import finished.')).toBeVisible()

		const report = page.locator('main').getByRole('listitem')
		await expect(report).toHaveCount(1)
		await expect(report).toContainText('Playlists')
	})

	test('restores a TubeHaus backup with its lists, ratings and saved position', async ({
		page,
		baseURL,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')
		await page.locator('input[type="file"]').setInputFiles('tests/fixtures/tubehaus-server.json')
		await expect(page.getByText(/^TubeHaus export · /u)).toBeVisible()
		await expect(page.getByText(/1 saved position/u)).toContainText(
			'Subscription groups, Shorts recommendations and YouTube Music',
		)
		await expect(page.getByRole('checkbox', { name: /Watch later 2 videos/u })).toBeChecked()
		await expect(page.getByRole('checkbox', { name: /Liked videos 2 videos/u })).toBeChecked()
		await expect(page.getByRole('checkbox', { name: /Dislikes 1 video/u })).toBeChecked()
		await expect(page.getByRole('checkbox', { name: /Hidden channels 1 channel/u })).toBeChecked()

		// Skip the only section that would fetch from YouTube in the offline suite.
		await page.getByRole('checkbox', { name: /Subscriptions/u }).uncheck()
		await page.getByRole('button', { name: 'Import selected' }).click()
		await expect(page.getByText('Import finished.')).toBeVisible()
		await expect(page.locator('main').getByRole('listitem')).toHaveCount(6)

		await page.goto('/feed/history')
		await expect(page.locator('#history-list')).toContainText('Winter salad')
		await expect(page.getByRole('progressbar', { name: 'Watch progress' })).toHaveAttribute(
			'aria-valuenow',
			'25',
		)
		await page.goto('/playlist?list=LL')
		await expect(page.locator('#playlist-list > li')).toHaveText([/Winter salad/u, /Making stock/u])
		await page.goto('/playlist?list=WL')
		await expect(page.locator('#playlist-list > li')).toHaveText([/Making stock/u, /Winter salad/u])
		await page.goto('/account/hidden')
		await expect(page.getByText('Quiet channel', { exact: true })).toBeVisible()

		// An empty patch reads back viewer state without looking up the video on YouTube.
		const state = await page.request.patch('/api/watch/tubehaus00I', {
			data: {},
			headers: { origin: baseURL ?? '' },
		})

		expect(await state.json()).toMatchObject({ viewer: { rating: -1 } })
	})

	test('downloads a backup that restores the library in a new account', async ({ page }) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')
		await page.locator('input[type="file"]').setInputFiles('tests/fixtures/tubehaus-server.json')
		// Subscriptions would warm feeds from YouTube, which this offline suite must not reach.
		await page.getByRole('checkbox', { name: /Subscriptions/u }).uncheck()
		await page.getByRole('button', { name: 'Import selected' }).click()
		await expect(page.getByText('Import finished.')).toBeVisible()

		const downloading = page.waitForEvent('download')
		await page.getByRole('link', { name: 'Download backup' }).click()
		const download = await downloading
		expect(download.suggestedFilename()).toMatch(/^sousvide-backup-\d{4}-\d{2}-\d{2}\.json$/u)

		const saved = test.info().outputPath(download.suggestedFilename())
		await download.saveAs(saved)
		expect(await file(saved).json()).toMatchObject({
			format: 'sousvide-backup',
			version: 1,
			playlists: [{ title: 'Recipes', privacy: 'private' }],
		})

		await page.context().clearCookies()
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')
		await page.locator('input[type="file"]').setInputFiles(saved)
		await expect(page.getByText(/^sousvide export · /u)).toBeVisible()
		await page.getByRole('button', { name: 'Import selected' }).click()
		await expect(page.getByText('Import finished.')).toBeVisible()

		await page.goto('/feed/history')
		await expect(page.locator('#history-list')).toContainText('Winter salad')
		await expect(page.getByRole('progressbar', { name: 'Watch progress' })).toHaveAttribute(
			'aria-valuenow',
			'25',
		)
		await page.goto('/playlist?list=WL')
		await expect(page.locator('#playlist-list > li')).toHaveText([/Making stock/u, /Winter salad/u])
	})

	test('shows TubeHaus progress even when the video has fallen out of history', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')
		await page.locator('input[type="file"]').setInputFiles('tests/fixtures/tubehaus-browser.json')
		await page.getByRole('button', { name: 'Import watch history' }).click()
		await expect(page.getByText('Import finished.')).toBeVisible()

		await page.goto('/feed/history')
		const row = page.locator('#history-list li[data-video-id="tubehaus00Q"]')
		await expect(row).toContainText('tubehaus00Q')
		await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
	})

	test('an unknown file gets its own state with the issue link, and nothing to choose', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')

		const unknown = test.info().outputPath('notes.txt')
		await write(unknown, 'not an export')
		await page.locator('input[type="file"]').setInputFiles(unknown)

		await expect(page.getByText('Data format is not recognized')).toBeVisible()
		await expect(page.getByRole('link', { name: 'Report it on GitHub' })).toHaveAttribute(
			'href',
			'https://github.com/crutchcrew/sousvide/issues/new',
		)
		await expect(page.getByRole('checkbox')).toHaveCount(0)
		await expect(page.getByRole('button', { name: /^Import/u })).toHaveCount(0)
	})

	test('a Takeout archive without YouTube data says what to export, not that it is unrecognized', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')

		const archive = test.info().outputPath('takeout.zip')
		await write(archive, zipSync({ 'Takeout/Drive/notes.txt': strToU8('not YouTube') }))
		await page.locator('input[type="file"]').setInputFiles(archive)

		await expect(page.getByRole('alert')).toContainText('We couldn’t read takeout.zip.')
		await expect(page.getByRole('alert')).toContainText(
			'Choose “YouTube and YouTube Music” when you export from Google Takeout',
		)
		await expect(page.getByText('Data format is not recognized')).toHaveCount(0)
	})

	test('works from the keyboard: focus follows the file, and an empty choice explains itself', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')

		const exported = test.info().outputPath('export.json')
		await write(exported, EXPORT)

		await page.getByRole('button', { name: 'Choose a file' }).focus()
		const chooser = page.waitForEvent('filechooser')
		await page.keyboard.press('Enter')
		const picker = await chooser
		await picker.setFiles(exported)

		// The action is the first thing to reach, and the reading is announced.
		await expect(page.getByRole('button', { name: 'Import selected' })).toBeFocused()
		await expect(
			page.getByRole('status').filter({ hasText: 'Invidious export recognized' }),
		).toHaveCount(1)

		for (const name of [/Subscriptions/u, /Playlists/u, /Watch history/u]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- keyboard steps happen one after another
			await page.getByRole('checkbox', { name }).focus()
			// oxlint-disable-next-line eslint/no-await-in-loop -- keyboard steps happen one after another
			await page.keyboard.press('Space')
		}

		const action = page.getByRole('button', { name: 'Import selected' })
		await expect(action).toBeDisabled()
		await expect(action).toHaveAccessibleDescription('Select at least one to import.')

		// Starting over by keyboard puts focus back on the drop area's button.
		await page.getByRole('button', { name: 'Choose another file' }).focus()
		await page.keyboard.press('Enter')
		await expect(page.getByRole('button', { name: 'Choose a file' })).toBeFocused()
	})
})
