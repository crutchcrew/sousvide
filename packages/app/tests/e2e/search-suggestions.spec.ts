import { AxeBuilder } from '@axe-core/playwright'
import { devices, expect, type Page, test } from '@playwright/test'

import { expectAsked, openField, options, stubServer, suggest } from './setup/search-suggestions'

test.describe('search suggestions', () => {
	test('are picked with the arrow keys and Enter, and closed with Escape', async ({ page }) => {
		const hosts = new Set<string>()
		page.on('request', (request) => hosts.add(new URL(request.url()).host))

		const asked = await stubServer(page)
		// The header's field: Escape in it also closes the folded search or leaves the field.
		const field = await openField(page, '/search')

		await field.pressSequentially('cats')
		await expect(options(page)).toHaveText(['cats videos', 'cats music', 'cats live'])
		expect(asked).toEqual(['cats'])
		await expect(field).toHaveAttribute('aria-expanded', 'true')

		const audit = await new AxeBuilder({ page }).include('header [role="search"]').analyze()
		expect(audit.violations).toEqual([])

		await field.press('Escape')
		await expect(options(page)).toHaveCount(0)
		await expect(field).toBeFocused()
		await expect(field).toHaveValue('cats')

		await field.pressSequentially('!')
		await expect(options(page)).toHaveCount(3)
		await field.press('ArrowUp')
		await expect(options(page).nth(2)).toHaveAttribute('aria-selected', 'true')
		await field.press('ArrowDown')
		await expect(field).not.toHaveAttribute('aria-activedescendant')
		await field.press('ArrowDown')
		await field.press('ArrowDown')

		const id = await options(page).nth(1).getAttribute('id')
		await expect(field).toHaveAttribute('aria-activedescendant', id ?? '')
		await expect(field).toHaveValue('cats!')
		await field.press('Enter')
		await expect(page).toHaveURL(/\/search\?q=cats%21\+music$/u)
		expect([...hosts]).toEqual([new URL(page.url()).host])
	})

	test('are picked by touch on a phone', async ({ browser, baseURL }) => {
		const { defaultBrowserType: _browser, ...phone } = devices['Pixel 7']
		const context = await browser.newContext({ ...phone, baseURL })
		const page = await context.newPage()
		await stubServer(page)

		// The search page's own field: the header's is folded away here.
		const field = await openField(page, '/search')

		await field.tap()
		await field.pressSequentially('cats')
		await options(page).nth(1).tap()
		await expect(page).toHaveURL(/\/search\?q=cats\+music$/u)
		await context.close()
	})

	test('ignore answers that come late, also after the field is cleared', async ({ page }) => {
		const late = Promise.withResolvers<undefined>()

		const asked = await stubServer(page, async (route, query) => {
			if (query === 'c' || query === 'dogs') {
				await late.promise
			}

			// The page may have cancelled the request by now.
			await suggest(route, query).catch(() => null)
		})

		const field = await openField(page)

		await field.pressSequentially('c')
		await expect.poll(() => asked).toEqual(['c'])
		await field.pressSequentially('ats')
		await expect(options(page).first()).toHaveText('cats videos')

		await field.fill('dogs')
		await expect.poll(() => asked).toEqual(['c', 'cats', 'dogs'])
		await page.getByRole('button', { name: 'Clear search' }).click()
		late.resolve()
		await page.waitForLoadState('networkidle')
		await expect(field).toHaveValue('')
		await expect(options(page)).toHaveCount(0)

		await expectAsked(page, asked, ['c', 'cats', 'dogs'])
	})

	for (const { by, pick } of [
		{
			by: 'the arrow keys',
			pick: async (page: Page, answerLate: () => Promise<void>) => {
				const field = page.getByRole('combobox', { name: 'Search' })

				await field.press('ArrowDown')
				await field.press('ArrowDown')
				await answerLate()
				await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true')
				await field.press('Enter')
			},
		},
		{
			by: 'the mouse',
			pick: async (page: Page, answerLate: () => Promise<void>) => {
				await options(page).nth(1).hover()
				await page.mouse.down()
				await answerLate()
				await page.mouse.up()
			},
		},
	]) {
		test(`keep the option picked with ${by} when an answer comes late`, async ({ page }) => {
			const late = Promise.withResolvers<undefined>()

			const asked = await stubServer(page, async (route, query) => {
				if (query === 'cats') {
					await late.promise
				}

				const suggestions = ['cats videos', 'cats music', 'cat live']
				// The page may have cancelled the request by now.
				await route.fulfill({ json: { query, suggestions } }).catch(() => null)
			})

			const field = await openField(page)

			await field.pressSequentially('cat')
			await expect(options(page)).toHaveCount(3)
			await field.pressSequentially('s')
			await expect(options(page)).toHaveText(['cats videos', 'cats music'])
			await expect.poll(() => asked).toEqual(['cat', 'cats'])
			await pick(page, async () => {
				late.resolve()
				await expectAsked(page, asked, ['cat', 'cats'])
			})
			await expect(page).toHaveURL(/\/search\?q=cats\+music$/u)
		})
	}

	test('work in a browser without URL.parse', async ({ page }) => {
		await page.addInitScript(() => {
			Reflect.deleteProperty(URL, 'parse')
		})

		const asked = await stubServer(page)
		const field = await openField(page)

		await field.fill('cats')
		await expect(options(page).first()).toHaveText('cats videos')
		await field.fill('youtube cats')
		await expect(options(page).first()).toHaveText('youtube cats videos')
		await field.fill('youtube.com/@handle/videos')
		await expect(options(page)).toHaveCount(0)
		await expectAsked(page, asked, ['cats', 'youtube cats'])
	})

	test('ask for nothing for an empty field or a link', async ({ page }) => {
		const asked = await stubServer(page)
		const field = await openField(page)

		for (const text of [
			'   ',
			'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			'youtu.be/dQw4w9WgXcQ',
			'youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw',
			'm.youtube.com/@handle/videos',
			'youtube.com/playlist?list=PL0123456789',
		]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- one field takes them one after another
			await field.fill(text)
			// oxlint-disable-next-line eslint/no-await-in-loop -- see above
			await expectAsked(page, asked, [])
		}

		// Words about YouTube are a query like any other.
		await field.fill('youtube.com cats')
		await expect(options(page)).toHaveCount(3)
	})

	test('wait for the end of an IME composition', async ({ page }) => {
		const asked = await stubServer(page)
		const field = await openField(page)
		const keyboard = await page.context().newCDPSession(page)

		await field.focus()
		await keyboard.send('Input.imeSetComposition', {
			text: 'ねこ',
			selectionStart: 2,
			selectionEnd: 2,
		})
		await expect(field).toHaveValue('ねこ')
		await expectAsked(page, asked, [])

		await keyboard.send('Input.insertText', { text: '猫' })
		await expect(options(page).first()).toHaveText('猫 videos')
		expect(asked).toEqual(['猫'])
	})

	test('leave the search working after YouTube failing', async ({ page }) => {
		const asked = await stubServer(page, async (route, query) => {
			await (query === 'cats' ? route.fulfill({ status: 502 }) : suggest(route, query))
		})

		const field = await openField(page)

		await field.fill('cats')
		await expectAsked(page, asked, ['cats'])
		await expect(options(page)).toHaveCount(0)

		await field.fill('dogs')
		await expect(options(page)).toHaveCount(3)
		await field.press('Enter')
		await expect(page).toHaveURL(/\/search\?q=dogs$/u)
	})

	for (const { form, retryAfter } of [
		{ form: 'in seconds', retryAfter: () => '3' },
		{ form: 'as a date', retryAfter: () => new Date(Date.now() + 4000).toUTCString() },
	]) {
		test(`wait out a rate limit given ${form}`, async ({ page }) => {
			const asked = await stubServer(page, async (route, query) => {
				await (query === 'cats'
					? route.fulfill({ status: 429, headers: { 'Retry-After': retryAfter() } })
					: suggest(route, query))
			})

			const field = await openField(page)
			const limited = page.waitForResponse('**/api/search/suggestions?*')

			await field.fill('cats')
			await limited
			await field.fill('dogs')
			await expectAsked(page, asked, ['cats'])
			await expect(options(page)).toHaveCount(3)
			expect(asked).toEqual(['cats', 'dogs'])
		})
	}

	test('leave a plain search form without JavaScript', async ({ browser, baseURL }) => {
		const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
		const page = await context.newPage()
		const asked = await stubServer(page)

		await page.goto('/')
		await page.getByRole('searchbox', { name: 'Search' }).fill('cats')
		await page.getByRole('searchbox', { name: 'Search' }).press('Enter')
		await expect(page).toHaveURL(/\/search\?q=cats$/u)
		expect(asked).toEqual([])
		await context.close()
	})
})
