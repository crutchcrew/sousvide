import { expect, test, type Locator, type Page } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

/** The script of the export picker, without which its choices can't change the link. A failed load is retried with a query. */
const PICKER = /\/_astro\/export-library\.[^/]*\.js/u

async function openSettings(page: Page): Promise<Locator> {
	await page.goto('/account/data', { waitUntil: 'domcontentloaded' })

	return page.getByRole('region', { name: 'Export your library' })
}

/** What the picker shows is what the link downloads: the whole backup, with no way to choose less. */
async function expectWholeBackup(section: Locator): Promise<void> {
	await expect(section.getByLabel('Format')).toBeDisabled()
	await expect(section.getByLabel('Format')).toHaveValue('sousvide')
	await expect(section.getByRole('checkbox')).toHaveCount(8)
	await expect(section.getByRole('checkbox', { checked: true, disabled: true })).toHaveCount(8)
	await expect(section.getByRole('link', { name: 'Download backup' })).toHaveAttribute(
		'href',
		'/api/exports/sousvide',
	)
}

test.describe('export before its script runs', () => {
	test.beforeEach(async ({ page }) => {
		// Registration is limited to three per address, so each test registers from its own one.
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
	})

	test('offers no choice until the script arrives, and then follows it', async ({ page }) => {
		const arrival = Promise.withResolvers<undefined>()

		await page.route(PICKER, async (route) => {
			await arrival.promise
			await route.continue()
		})

		const section = await openSettings(page)
		const history = section.getByRole('checkbox', { name: 'Watch history' })
		await expectWholeBackup(section)
		// A real click on the row: it has to leave the box as it is.
		await section.getByText('Watch history').click({ force: true })
		await expect(history).toBeChecked()

		arrival.resolve()
		await expect(history).toBeEnabled()
		await expect(history).toBeChecked()
		await history.uncheck()
		await expect(section.getByRole('link', { name: 'Download backup' })).toHaveAttribute(
			'href',
			/\?types=(?!.*history)/u,
		)
		await section.getByLabel('Format').selectOption('OPML')
		await expect(section.getByRole('link', { name: 'Download OPML file' })).toHaveAttribute(
			'href',
			'/api/exports/opml',
		)
	})

	test('looks the same until the script is late', async ({ page }) => {
		const arrival = Promise.withResolvers<undefined>()

		await page.route(PICKER, async (route) => {
			await arrival.promise
			await route.continue()
		})

		const section = await openSettings(page)
		const format = section.getByLabel('Format')
		await expect(format).toBeDisabled()
		// Dimmed only after a second; the delay is what keeps a normal load from flickering.
		await expect(format).toHaveCSS('transition-delay', '1s')
		await expect(format).toHaveCSS('opacity', '0.45')

		arrival.resolve()
		await expect(format).toBeEnabled()
		await expect(format).toHaveCSS('opacity', '1')
	})

	test('still downloads the whole backup when the script never loads', async ({ page }) => {
		await page.route(PICKER, async (route) => {
			await route.abort()
		})

		const section = await openSettings(page)
		await expectWholeBackup(section)

		const downloading = page.waitForEvent('download')
		await section.getByRole('link', { name: 'Download backup' }).click()
		const download = await downloading
		expect(download.suggestedFilename()).toMatch(/^sousvide-backup-/u)
	})
})
