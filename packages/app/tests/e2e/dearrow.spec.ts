import { env } from 'bun'

import { expect, test } from '@playwright/test'

import { signInAsAdmin } from './setup/helpers'

test.describe('DeArrow settings', () => {
	test('the switches save and survive a reload', async ({ page }) => {
		const section = page.getByRole('region', { name: 'DeArrow' })
		const titles = section.getByRole('checkbox', { name: 'Use DeArrow titles' })
		const thumbnails = section.getByRole('checkbox', { name: 'Use DeArrow thumbnails' })
		const casual = section.getByRole('checkbox', { name: 'Casual mode' })

		await signInAsAdmin(page)
		await page.goto('/account/player')
		await expect(titles).toBeChecked()
		await expect(thumbnails).toBeChecked()
		await expect(casual).not.toBeChecked()
		await expect(section.getByText('licensed CC BY-NC-SA 4.0')).toBeVisible()

		await titles.uncheck()
		await thumbnails.uncheck()
		await casual.check()
		await page.getByRole('button', { name: 'Save player settings' }).click()
		await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
		await page.reload()
		await expect(titles).not.toBeChecked()
		await expect(thumbnails).not.toBeChecked()
		await expect(casual).toBeChecked()
	})

	test.describe('on an instance with DeArrow off', () => {
		test.use({ baseURL: env.E2E_DOCS_URL })

		test('the section is not there', async ({ page }) => {
			await signInAsAdmin(page, 'docs')
			await page.goto('/account/player')
			await expect(page.getByRole('region', { name: 'SponsorBlock' })).toBeVisible()
			await expect(page.getByRole('region', { name: 'DeArrow' })).toHaveCount(0)
		})
	})
})
