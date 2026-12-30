import { expect, test, type Locator } from '@playwright/test'

import { signUpWithLibrary, startFormattingInstance } from './setup/formatting'
import { FORMATTING_CHANNEL, FORMATTING_VIDEOS } from './setup/formatting-ids'
import { chooseImportFile } from './setup/import-section'

/* Written by the Bun that also runs the server: whether Arabic puts a comma in it depends on the platform's ICU. */
const date = new Intl.DateTimeFormat('ar', { dateStyle: 'long', timeZone: 'UTC' }).format(
	Date.UTC(2026, 2, 6),
)

/** Hidden text and an island's props don't count: a person has to see each of these. */
async function expectVisible(locators: Locator[]): Promise<void> {
	await Promise.all(
		locators.map(async (locator) => {
			await expect(locator.filter({ visible: true }).first()).toBeVisible()
		}),
	)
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

		// Without scripts a page stays as the server wrote it
		const unhydrated = await browser.newContext({
			baseURL: instance.origin,
			javaScriptEnabled: false,
			storageState: await context.storageState(),
		})

		const serverPage = await unhydrated.newPage()

		/** Opens a page, and expects each text and tooltip both as the server wrote it and once hydrated. */
		async function expectOn(path: string, texts: string[], titles: string[] = []) {
			await Promise.all(
				[serverPage, page].map(async (target) => {
					await target.goto(path)
					await expect(target.locator('html')).toHaveAttribute('lang', 'ar')
					await target.waitForLoadState('networkidle')
					await expectVisible([
						...texts.map((text) => target.getByText(text)),
						...titles.map((title) => target.getByTitle(title)),
					])
				}),
			)
		}

		await expectOn('/feed/subscriptions', ['1 قناة', '1.2 ألف مشاهدة', 'قبل 3 ساعات'])
		await expectOn('/feed/history', [date])
		await expectOn('/feed/playlists', ['3 فيديوهات'])
		await expectOn(`/playlist?list=${list}`, ['3 فيديوهات', `آخر تحديث: ${date}`])
		await expectOn(`/channel/${FORMATTING_CHANNEL}`, ['1.2 مليون مشترك', '3 فيديوهات'])
		await expectOn('/search?q=formatting', ['1.23M views · 3 فيديوهات'])
		// A publish date that can't be read is left out instead of breaking the page
		await expectOn(`/watch?v=${FORMATTING_VIDEOS[2]}`, ['Formatted video'])
		await expectOn(
			`/watch?v=${FORMATTING_VIDEOS[0]}`,
			['1.2 ألف مشاهدة', date],
			['1,234 مشاهدة', '3 تعليقات'],
		)

		// The comments load in the browser, which picks the plural forms itself
		await page.getByRole('heading', { name: 'Comments' }).scrollIntoViewIfNeeded()
		await expect(page.getByText('قبل 3 سنوات')).toBeVisible()
		await expect(page.getByRole('img', { name: '11 إعجابًا' })).toBeVisible()
		await expect(page.getByRole('button', { name: '4 ردود' })).toBeVisible()

		// Importing counts in the browser too: the backup's preview comes after the page
		await page.goto('/account/data')
		await chooseImportFile(page, 'tests/fixtures/tubehaus-browser.json')
		await expect(page.getByText('يتضمن سجل المشاهدة 2 موضع محفوظ.')).toBeVisible()

		expect(problems).toEqual([])
		await unhydrated.close()
		await context.close()
	})
})
