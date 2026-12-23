import type { Locator, Page } from '@playwright/test'

/** The import part of the page: the export below it has checkboxes with the same names. */
export function importing(page: Page): Locator {
	return page.getByRole('region', { name: 'Your data' })
}
