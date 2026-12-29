import { Buffer } from 'node:buffer'

import { expect, test, type APIRequestContext } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { openE2eDb, register, signInAsAdmin } from './setup/helpers'

/* The not-found page is translated; the servers run with E2E_LOCALES=ar,de (playwright.config.ts). */
const PAGE = '/no-such-page'

const text = {
	en: { html: '<html lang="en" dir="ltr"', title: 'Page not found', dark: 'aria-label="Dark"' },
	ar: { html: '<html lang="ar" dir="rtl"', title: 'الصفحة غير موجودة', dark: 'aria-label="داكن"' },
}

/** The languages found in a GET of the page: one, when everything on it agrees. */
async function languageOf(request: APIRequestContext, path: string, headers = {}) {
	const response = await request.get(path, { headers: { Accept: 'text/html', ...headers } })
	const html = await response.text()

	const found = (['en', 'ar'] as const).filter((language) =>
		Object.values(text[language]).some((part) => html.includes(part)),
	)

	for (const part of found.flatMap((language) => Object.values(text[language]))) {
		expect(html).toContain(part)
	}

	return found
}

test.describe('interface language', () => {
	test('?hl= wins over the cookie, and the cookie over Accept-Language', async ({ request }) => {
		const arabic = { 'Accept-Language': 'ar-EG,ar;q=0.9,en;q=0.8' }
		const english = { 'Accept-Language': 'en' }

		expect(await languageOf(request, PAGE, english)).toEqual(['en'])
		expect(await languageOf(request, PAGE, arabic)).toEqual(['ar'])
		expect(await languageOf(request, PAGE, { ...arabic, Cookie: 'sousvide:locale=en' })).toEqual([
			'en',
		])
		expect(await languageOf(request, PAGE, { ...english, Cookie: 'sousvide:locale=ar' })).toEqual([
			'ar',
		])
		expect(
			await languageOf(request, `${PAGE}?hl=ar`, { ...english, Cookie: 'sousvide:locale=en' }),
		).toEqual(['ar'])
		expect(await languageOf(request, `${PAGE}?hl=xx`, english)).toEqual(['en'])
	})

	test('the account preference wins over the cookie and loses to ?hl=', async ({ page }) => {
		const user = credentialsFactory.build()
		await register(page, user)

		// Nothing writes the preference yet (#58): store it, then save another one so the server reads the row again
		using db = openE2eDb()
		db.query(
			"update users set preferences = json_set(preferences, '$.language', 'ar') where username = ?",
		).run(user.username)

		const { origin } = new URL(page.url())
		await page.request.patch('/api/account/preferences', {
			data: { colorScheme: 'dark' },
			headers: { Origin: origin },
		})
		await page.context().addCookies([{ name: 'sousvide:locale', value: 'en', url: origin }])

		await page.goto(PAGE)
		await expect(page.locator('html')).toHaveAttribute('lang', 'ar')

		await page.goto(`${PAGE}?hl=en`)
		await expect(page.locator('html')).toHaveAttribute('lang', 'en')
	})

	test('?hl= survives a rewrite to the not-found page', async ({ page }) => {
		await signInAsAdmin(page)

		await page.goto('/docs/no-such-page?hl=ar')
		await expect(page.getByRole('heading', { name: text.ar.title })).toBeVisible()
		await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
	})

	test('navigating to a page in another language renders the whole page in it', async ({
		page,
	}) => {
		await signInAsAdmin(page)
		await page.goto(`${PAGE}?hl=ar`)
		await page.getByRole('banner').getByRole('link', { name: 'Home' }).click()
		await expect(page.locator('html')).toHaveAttribute('lang', 'en')

		await page.getByRole('button', { name: 'Account menu' }).click()
		await expect(page.getByRole('menuitemradio', { name: 'Dark' })).toBeVisible()

		// The sidebar's server islands load too, which a header swapped in by the router can't do
		await expect(page.locator('[data-live-count]')).toBeAttached()
	})

	test('overlapping requests each keep their own language', async ({ request }) => {
		const languages = Array.from({ length: 30 }, () => ['en', 'ar'] as const).flat()

		const rendered = await Promise.all(
			languages.map(async (language) => languageOf(request, PAGE, { 'Accept-Language': language })),
		)

		expect(rendered).toEqual(languages.map((language) => [language]))
	})

	test('an island hydrates in the language the server rendered', async ({ page }) => {
		const problems: string[] = []
		page.on('console', (message) => {
			if (/hydration/iu.test(message.text())) {
				problems.push(message.text())
			}
		})
		page.on('pageerror', (error) => problems.push(error.message))

		// The browser asks for English, so an island that found its own language would switch to it
		await page.goto(`${PAGE}?hl=ar`)

		const themes = page.getByRole('radiogroup', { name: 'المظهر' })
		await expect(page.locator('astro-island[ssr]').filter({ has: themes })).toHaveCount(0)
		await themes.getByRole('radio', { name: 'داكن' }).click()
		await expect(themes.getByRole('radio', { name: 'داكن' })).toBeChecked()

		// This message has no Arabic yet, so it alone is in English
		await expect(page.getByRole('heading', { name: text.ar.title })).toBeVisible()
		await expect(page.getByText("The page you're looking for")).toBeVisible()
		expect(problems).toEqual([])
	})

	test('password fields take their text from the catalog', async ({ page }) => {
		// A click before an island hydrates does nothing
		const hydrating = page.locator('astro-island[ssr]')

		await page.goto('/signup?hl=ar')
		await expect(hydrating).toHaveCount(0)
		await page.getByRole('button', { name: 'إظهار تكرار كلمة المرور' }).click()
		await expect(page.getByRole('button', { name: 'إخفاء تكرار كلمة المرور' })).toBeVisible()

		await page.goto('/signin?hl=ar')
		await expect(hydrating).toHaveCount(0)
		await page.getByRole('button', { name: 'إظهار كلمة المرور' }).click()
		await expect(page.getByRole('button', { name: 'إخفاء كلمة المرور' })).toBeVisible()

		await signInAsAdmin(page)

		await page.goto('/account/security?hl=ar')
		await expect(hydrating).toHaveCount(0)
		await expect(page.locator('label[for="currentPassword"]')).toContainText('مطلوب')
		await expect(page.getByRole('button', { name: 'إظهار كلمة المرور' })).toHaveCount(3)
		await page.getByRole('button', { name: 'Delete account…' }).click()
		await expect(
			page.getByRole('dialog').getByRole('button', { name: 'إظهار كلمة المرور' }),
		).toBeVisible()
	})

	test('the avatar drop zone takes its text from the catalog', async ({ page }) => {
		await signInAsAdmin(page)
		await page.goto('/account?hl=ar')
		await expect(page.locator('astro-island[ssr]')).toHaveCount(0)

		const upload = page.locator('[data-slot="file-upload"]')
		const picker = upload.locator('input[type="file"]')
		await expect(
			upload.getByRole('button', { name: 'منطقة رفع الملفات. اسحب ملفًا وأفلته أو اضغط للتصفح' }),
		).toContainText('اسحب وأفلت أو انقر للرفع')
		await expect(upload).toContainText(/الحد الأقصى 2\sم\.ب/u)

		const file = { name: '$& me.png', mimeType: 'image/png' }
		await picker.setInputFiles({ ...file, buffer: Buffer.alloc(2 * 1024 * 1024 + 1) })
		await expect(upload.getByRole('alert')).toHaveText(/^لم تُضف الملفات التي تتجاوز 2\sم\.ب$/u)

		await picker.setInputFiles({ ...file, buffer: Buffer.alloc(1536) })
		await expect(upload).toContainText(/1\.5\sكيلوبايت/u)
		await expect(
			upload.getByRole('button', { name: '$& me.png. أفلت ملفًا أو اضغط لاستبداله' }),
		).toBeVisible()
		await upload.getByRole('button', { name: 'إزالة $& me.png' }).click()
		await expect(upload.getByRole('alert')).toHaveCount(0)
		await expect(upload).toContainText('اسحب وأفلت أو انقر للرفع')
	})
})
