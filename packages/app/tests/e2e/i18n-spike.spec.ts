import { expect, test, type BrowserContext } from '@playwright/test'

const text = {
	en: { late: 'English', heading: 'Watch later', zero: 'Nothing saved yet', one: '1 video saved' },
	ru: {
		late: 'Русский',
		heading: 'Посмотреть позже',
		zero: 'Пока ничего не сохранено',
		one: 'Сохранено 1 видеозапись',
	},
}

/* The page's own cookie is readable by scripts; an HttpOnly one stands in for a language only the server knows. */
async function useLanguage(context: BrowserContext, url: string, httpOnly = false) {
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'ru', url, httpOnly }])
}

test.describe('i18n spike', () => {
	test('concurrent requests keep their own language while they stream', async ({ request }) => {
		const readers = [
			{ language: 'en', expected: text.en, other: text.ru },
			{ language: 'ru', expected: text.ru, other: text.en },
		]

		const requests = Array.from({ length: 30 }, () => readers).flat()

		const pages = await Promise.all(
			requests.map(async (reader, index) => {
				// Uneven waits, so the pages finish out of order and every render overlaps others
				const response = await request.get(
					`/spike/i18n?strings=ambient&delay=${(index * 37) % 200}`,
					{ headers: { 'Accept-Language': reader.language } },
				)

				return { reader, html: await response.text() }
			}),
		)

		for (const { reader, html } of pages) {
			expect(html).toContain(`<html lang="${reader.language}"`)
			expect(html).toContain(`data-locale="${reader.language}"`)
			expect(html).toContain(reader.expected.late)
			expect(html).toContain(reader.expected.heading)
			expect(html).not.toContain(reader.other.heading)
		}
	})

	for (const strings of ['props', 'paraglide', 'dictionary']) {
		test(`the ${strings} island hydrates in the language the server rendered`, async ({
			page,
			context,
			baseURL,
		}) => {
			const warnings: string[] = []
			page.on('console', (message) => warnings.push(message.text()))
			page.on('pageerror', (error) => warnings.push(`hydration or script error: ${error.message}`))

			// The browser asks for English; only the server can see that this visitor reads Russian
			await useLanguage(context, baseURL ?? '', true)
			const response = await page.goto(`/spike/i18n?strings=${strings}`)
			// Inside the element: the island's serialized props carry the same text
			expect(await response?.text()).toMatch(new RegExp(`<h2[^>]*>${text.ru.heading}<`, 'u'))

			const queue = page.getByTestId('queue')
			await expect(page.locator('astro-island[ssr]').filter({ has: queue })).toHaveCount(0)
			await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
			await expect(queue.getByRole('heading')).toHaveText(text.ru.heading)
			await expect(queue.getByRole('status')).toHaveText(text.ru.zero)

			await queue.getByRole('button', { name: 'Добавить видео' }).click()
			await expect(queue.getByRole('status')).toHaveText(text.ru.one)
			await queue.getByRole('button', { name: 'Добавить видео' }).click()
			await expect(queue.getByRole('status')).toHaveText('Сохранено 2 видеозаписи')

			expect(warnings.filter((warning) => /hydration/iu.test(warning))).toEqual([])
		})
	}

	test('an island left to find its own language switches away from the server’s', async ({
		page,
		context,
		baseURL,
	}) => {
		await useLanguage(context, baseURL ?? '', true)

		const response = await page.goto('/spike/i18n?strings=ambient')
		expect(await response?.text()).toContain(text.ru.heading)

		await page.getByTestId('queue').getByRole('button').first().click()
		await expect(page.getByTestId('queue').getByRole('status')).toHaveText(text.en.one)
	})
})
