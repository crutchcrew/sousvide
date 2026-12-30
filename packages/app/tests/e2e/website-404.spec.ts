import { env } from 'bun'

import { expect, test } from '@playwright/test'
import { t } from '@sousvide/website/i18n'
import { LANGUAGE_TAGS, LOCALE_NAMES, type Locale } from '@sousvide/website/i18n/locales'

/* GitHub Pages answers every missing path with the website's one 404 page, localized by the path's prefix. */
test.describe('the website 404 page', () => {
	test.use({ baseURL: env.E2E_WEBSITE_URL })

	const cases: { path: string; locale: Locale; prefix: string }[] = [
		{ path: '/fr/no-such-page', locale: 'fr', prefix: '/fr' },
		{ path: '/ja/docs/no-such-page', locale: 'ja', prefix: '/ja' },
		{ path: '/xx/no-such-page', locale: 'en', prefix: '' },
		{ path: '/no-such-page', locale: 'en', prefix: '' },
	]

	for (const { path, locale, prefix } of cases) {
		test(`at ${path}, the header and the page are in ${LOCALE_NAMES[locale]}`, async ({ page }) => {
			const response = await page.goto(path)
			expect(response?.status()).toBe(404)

			const main = page.getByRole('main')
			await expect(main.getByRole('heading', { level: 1 })).toHaveText(
				t(locale, 'site.notFound.title'),
			)
			await expect(
				main.getByRole('link', { name: t(locale, 'site.notFound.home') }),
			).toHaveAttribute('href', `${prefix}/`)
			await expect(main.getByRole('link', { name: t(locale, 'docs.title') })).toHaveAttribute(
				'href',
				`${prefix}/docs`,
			)

			const header = page.getByRole('banner')
			const nav = header.getByRole('navigation', { name: t(locale, 'site.mainNavigation') })
			await expect(nav.getByRole('link', { name: t(locale, 'site.docs') })).toHaveAttribute(
				'href',
				`${prefix}/docs`,
			)
			await expect(nav.getByRole('link', { name: t(locale, 'site.compare') })).toHaveAttribute(
				'href',
				`${prefix}/compare`,
			)
			await expect(header.getByRole('link', { name: t(locale, 'site.cta') })).toHaveAttribute(
				'href',
				`${prefix}/docs/getting-started/quick-start`,
			)
			// The menu sheet's copies of the links too, and its language chips.
			await expect(
				header.locator(`a[href="${prefix}/docs"], a[href="${prefix}/compare"]`),
			).toHaveCount(4)
			await expect(header.locator('[data-slot="chip"][aria-current="page"]')).toHaveAttribute(
				'hreflang',
				LANGUAGE_TAGS[locale],
			)

			const language = header.getByRole('button', {
				name: `${t(locale, 'site.language')}: ${locale.toUpperCase()}`,
			})

			await expect(language).toHaveText(locale.toUpperCase())
			await language.click()
			await expect(page.getByRole('menuitemradio', { name: LOCALE_NAMES[locale] })).toBeChecked()
			// The whole page carries the language, for assistive technology; the footer stays English.
			await expect(page.locator('html')).toHaveAttribute('lang', LANGUAGE_TAGS[locale])
			expect(
				await page
					.getByRole('contentinfo')
					.evaluate((footer) => footer.closest('[lang]')?.getAttribute('lang')),
			).toBe('en')
		})
	}

	test.describe('on a phone', () => {
		test.use({ viewport: { width: 390, height: 800 } })

		test('the menu sheet is in the language of the path', async ({ page }) => {
			await page.goto('/fr/no-such-page')
			await page.getByRole('button', { name: t('fr', 'docs.openMenu') }).click()

			const sheet = page.getByRole('dialog', { name: t('fr', 'docs.menu') })
			await expect(sheet.getByRole('link', { name: t('fr', 'site.compare') })).toHaveAttribute(
				'href',
				'/fr/compare',
			)
			await expect(sheet.getByRole('navigation', { name: t('fr', 'site.language') })).toBeVisible()
			await expect(sheet.getByRole('link', { name: LOCALE_NAMES.fr })).toHaveAttribute(
				'aria-current',
				'page',
			)
			await expect(sheet.getByRole('button', { name: t('fr', 'docs.closeMenu') })).toBeVisible()
		})
	})
})
