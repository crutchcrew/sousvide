import { file } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, test } from '@playwright/test'
import { unzipSync } from 'fflate'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'
import { importing } from './setup/import-section'

test.describe('export', () => {
	// Registration is limited to three per address, so each test registers from its own one.
	test.beforeEach(async ({ page }) => {
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('downloads a backup that restores the library in a new account', async ({ page }) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')
		await page.locator('input[type="file"]').setInputFiles('tests/fixtures/tubehaus-server.json')
		// Subscriptions would warm feeds from YouTube, which this offline suite must not reach.
		await importing(page)
			.getByRole('checkbox', { name: /Subscriptions/u })
			.uncheck()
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

	test('exports to another app, with what it can hold and what was chosen', async ({ page }) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')
		await page.locator('input[type="file"]').setInputFiles('tests/fixtures/tubehaus-server.json')
		// Subscriptions would warm feeds from YouTube, which this offline suite must not reach.
		await importing(page)
			.getByRole('checkbox', { name: /Subscriptions/u })
			.uncheck()
		await page.getByRole('button', { name: 'Import selected' }).click()
		await expect(page.getByText('Import finished.')).toBeVisible()

		const section = page.getByRole('region', { name: 'Export your library' })
		await expect(section.getByRole('checkbox')).toHaveCount(8)
		await section.getByLabel('Format').selectOption('Invidious')
		await expect(section.getByRole('checkbox')).toHaveCount(5)
		await expect(section.getByLabel('Format')).toHaveAccessibleDescription(/private playlists/u)
		await section.getByRole('checkbox', { name: 'Watch history' }).uncheck()

		const downloading = page.waitForEvent('download')
		await section.getByRole('link', { name: 'Download Invidious file' }).click()
		const download = await downloading
		expect(download.suggestedFilename()).toMatch(/^invidious-export-\d{4}-\d{2}-\d{2}\.json$/u)

		const saved = test.info().outputPath(download.suggestedFilename())
		await download.saveAs(saved)
		const exported: unknown = await file(saved).json()
		expect(exported).toMatchObject({
			subscriptions: [],
			playlists: [
				{ title: 'Recipes', privacy: 'Private' },
				{ title: 'Liked videos', privacy: 'Private' },
				{ title: 'Watch later', privacy: 'Private' },
			],
		})
		expect(exported).not.toHaveProperty('watch_history')
		expect(exported).not.toHaveProperty('preferences')
	})

	test('exports to FreeTube as a ZIP with a file for each kind that was chosen', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')

		const section = page.getByRole('region', { name: 'Export your library' })
		await section.getByLabel('Format').selectOption('FreeTube')
		await expect(section.getByLabel('Format')).toHaveAccessibleDescription(/Unpack the ZIP first/u)
		await section.getByRole('checkbox', { name: 'Watch history' }).uncheck()

		const downloading = page.waitForEvent('download')
		await section.getByRole('link', { name: 'Download FreeTube file' }).click()
		const download = await downloading
		expect(download.suggestedFilename()).toMatch(/^freetube-\d{4}-\d{2}-\d{2}\.zip$/u)

		const saved = test.info().outputPath(download.suggestedFilename())
		await download.saveAs(saved)
		const files = unzipSync(await file(saved).bytes())
		expect(Object.keys(files)).toEqual(['freetube-profiles.db', 'freetube-playlists.db'])
	})

	test('an export offers only what the format holds, and nothing to download without a choice', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')

		const section = page.getByRole('region', { name: 'Export your library' })
		await section.getByRole('checkbox', { name: 'Watch history' }).uncheck()
		await section.getByLabel('Format').selectOption('OPML')
		const playlists = section.getByRole('checkbox', { name: /Playlists.*only subscriptions/u })
		await expect(playlists).toBeDisabled()
		await expect(playlists).not.toBeChecked()
		await section.getByRole('checkbox', { name: 'Subscriptions', exact: true }).uncheck()
		await expect(section.getByRole('link', { name: 'Download OPML file' })).toBeDisabled()
		await expect(section.getByText('Select at least one to download.')).toBeVisible()

		// What was unticked stays so for the next format.
		await section.getByLabel('Format').selectOption('sousvide backup')
		await expect(section.getByRole('checkbox', { name: 'Watch history' })).not.toBeChecked()
		await expect(section.getByRole('checkbox', { name: 'Playlists' })).toBeChecked()
	})

	test('exports to NewPipe as a database, and says that importing it replaces everything', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/account/data')
		await page.locator('input[type="file"]').setInputFiles('tests/fixtures/tubehaus-server.json')
		// Subscriptions would warm feeds from YouTube, which this offline suite must not reach.
		await importing(page)
			.getByRole('checkbox', { name: /Subscriptions/u })
			.uncheck()
		await page.getByRole('button', { name: 'Import selected' }).click()
		await expect(page.getByText('Import finished.')).toBeVisible()

		const section = page.getByRole('region', { name: 'Export your library' })
		const format = section.getByLabel('Format')
		await format.selectOption('NewPipe')
		await expect(format).toHaveAccessibleDescription(/replaces all.*Export database/u)

		const downloading = page.waitForEvent('download')
		await section.getByRole('link', { name: 'Download NewPipe file' }).click()
		const download = await downloading
		expect(download.suggestedFilename()).toMatch(/^newpipe-export-\d{4}-\d{2}-\d{2}\.zip$/u)

		const saved = test.info().outputPath(download.suggestedFilename())
		await download.saveAs(saved)
		const files = unzipSync(await file(saved).bytes())
		expect(Object.keys(files)).toEqual(['newpipe.db'])

		const database = Database.deserialize(files['newpipe.db'])
		expect(database.query('SELECT name FROM playlists ORDER BY display_index').values()).toEqual([
			['Recipes'],
			['Liked videos'],
			['Watch later'],
		])
		database.close()
	})
})
