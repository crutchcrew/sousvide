import { expect, test } from '@playwright/test'

import { signUpWithLibrary, startFormattingInstance } from './setup/formatting'
import { FORMATTING_CHANNEL, FORMATTING_VIDEOS } from './setup/formatting-ids'

/* Written by the Bun that also runs the server: whether Arabic puts a comma in it depends on the platform's ICU. */
const date = new Intl.DateTimeFormat('ar', { dateStyle: 'long', timeZone: 'UTC' }).format(
	Date.UTC(2026, 2, 6),
)

/** Intl puts no-break spaces between the parts of a number. */
function plainSpaces(html: string): string {
	return html.replaceAll(/&nbsp;|\s/gu, ' ')
}

test.describe('numbers, dates and plurals', () => {
	let instance: Awaited<ReturnType<typeof startFormattingInstance>>

	test.beforeAll(async () => {
		instance = await startFormattingInstance()
	})

	test.afterAll(async () => {
		await instance.stop()
	})

	test('follow the reader’s language and time zone, before and after hydration', async ({
		browser,
	}) => {
		// Tokyo is nine hours ahead of the server's UTC, so an evening there is the next day here
		const context = await browser.newContext({
			baseURL: instance.origin,
			timezoneId: 'Asia/Tokyo',
		})

		const page = await context.newPage()
		const problems: string[] = []
		page.on('console', (message) => {
			if (/hydration/iu.test(message.text())) {
				problems.push(message.text())
			}
		})
		page.on('pageerror', (error) => problems.push(error.message))

		const { list } = await signUpWithLibrary(page, instance.database)

		await context.addCookies([{ name: 'sousvide:locale', value: 'ar', url: instance.origin }])

		/** Opens a page, and expects each text both in the server's HTML and on the hydrated page. */
		async function expectOn(path: string, texts: string[]) {
			const response = await page.goto(path)
			const html = plainSpaces((await response?.text()) ?? '')

			await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
			await page.waitForLoadState('networkidle')

			const hydrated = plainSpaces(await page.content())

			// Lists, so that a failure names the text instead of printing the page
			expect(texts.filter((text) => !html.includes(text))).toEqual([])
			expect(texts.filter((text) => !hydrated.includes(text))).toEqual([])
		}

		await expectOn('/feed/subscriptions', ['1 قناة', '1.2 ألف مشاهدة', 'قبل 3 ساعات'])
		await expectOn('/feed/history', [date])
		await expectOn('/feed/playlists', ['3 فيديوهات'])
		await expectOn(`/playlist?list=${list}`, ['3 فيديوهات', `آخر تحديث: ${date}`])
		await expectOn(`/channel/${FORMATTING_CHANNEL}`, ['1.2 مليون مشترك', '3 فيديوهات'])
		await expectOn(`/watch?v=${FORMATTING_VIDEOS[0]}`, ['1,234 مشاهدة', date, '3 تعليقات'])

		// The comments load in the browser, which picks the plural forms itself
		await page.getByRole('heading', { name: 'Comments' }).scrollIntoViewIfNeeded()
		await expect(page.getByText('قبل 3 سنوات')).toBeVisible()
		await expect(page.getByRole('img', { name: '11 إعجابًا' })).toBeVisible()
		await expect(page.getByRole('button', { name: '4 ردود' })).toBeVisible()

		expect(problems).toEqual([])
		await context.close()
	})
})
