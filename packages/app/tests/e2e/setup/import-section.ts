import { expect, type Locator, type Page } from '@playwright/test'

/** The import part of the page: the export below it has checkboxes with the same names. */
export function importing(page: Page): Locator {
	return page.getByRole('region', { name: 'Your data' })
}

/** Chooses a file to import. The picker is an island: until it hydrates, a chosen file is ignored. */
export async function chooseImportFile(page: Page, path: string): Promise<void> {
	const input = page.locator('input[type="file"]')

	await expect(page.locator('astro-island', { has: input })).not.toHaveAttribute('ssr')
	await input.setInputFiles(path)
}
