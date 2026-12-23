import { AxeBuilder } from '@axe-core/playwright'
import { devices, expect, test, type Locator, type Page, type Route } from '@playwright/test'

import { register } from './setup/helpers'

const ENDPOINT = /\/api\/search\/suggestions\?/u

/** The site search for what was picked or typed, answered here so that nothing asks YouTube. */
const RESULTS = /\/search\?q=/u

type Answer = (route: Route, query: string) => Promise<void>

async function suggest(route: Route, query: string): Promise<void> {
	await route.fulfill({
		json: { query, suggestions: [`${query} videos`, `${query} music`, `${query} live`] },
	})
}

/** Answers the page's suggestion requests with `answer`, and returns the queries it asked for. */
async function stubServer(page: Page, answer: Answer = suggest): Promise<string[]> {
	const asked: string[] = []

	await page.route(ENDPOINT, async (route) => {
		const query = new URL(route.request().url()).searchParams.get('q') ?? ''
		asked.push(query)
		await answer(route, query)
	})
	await page.route(RESULTS, async (route) => {
		await route.fulfill({
			contentType: 'text/html',
			body: '<!doctype html><title>Results</title><h1>Results</h1>',
		})
	})

	return asked
}

/** Opens a page with a search field once its script took the field over. */
async function openField(page: Page, path = '/'): Promise<Locator> {
	await page.goto(path)

	const field = page.getByRole('combobox', { name: 'Search' })
	await expect(field).toBeVisible()

	return field
}

function options(page: Page): Locator {
	return page.getByRole('listbox', { name: 'Search suggestions' }).getByRole('option')
}

/** Registers an account and opens its setting. Registration is limited to three per address, so each test has its own. */
async function openAccountSetting(page: Page, address: string): Promise<Locator> {
	await page.setExtraHTTPHeaders({ 'x-forwarded-for': address })
	await register(page)
	await page.goto('/account/recommendations')

	const setting = page.getByRole('checkbox', { name: 'Search suggestions' })
	await expect(page.locator('astro-island', { has: setting })).not.toHaveAttribute('ssr')

	return setting
}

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

		// Neither the empty field nor a link asks for anything; the next word does.
		await field.fill('   ')
		await field.fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
		await field.fill('birds')
		await expect(options(page).first()).toHaveText('birds videos')
		expect(asked).toEqual(['c', 'cats', 'dogs', 'birds'])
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
		// Longer than typing has to pause for a request.
		// oxlint-disable-next-line playwright/no-wait-for-timeout -- what is checked is that nothing happens
		await page.waitForTimeout(600)
		expect(asked).toEqual([])

		await keyboard.send('Input.insertText', { text: '猫' })
		await expect(options(page).first()).toHaveText('猫 videos')
		expect(asked).toEqual(['猫'])
	})

	for (const { name, status, headers } of [
		{ name: 'a rate limit', status: 429, headers: { 'Retry-After': '1' } },
		{ name: 'YouTube failing', status: 502, headers: {} },
	]) {
		test(`leave the search working after ${name}`, async ({ page }) => {
			const asked = await stubServer(page, async (route, query) => {
				await (query === 'cats'
					? route.fulfill({ status, headers, json: { error: { code: 'X', message: 'No' } } })
					: suggest(route, query))
			})

			const field = await openField(page)

			await field.fill('cats')
			await expect.poll(() => asked).toEqual(['cats'])
			await expect(options(page)).toHaveCount(0)

			// The next query recovers by itself, a rate limited one after the wait.
			await field.fill('dogs')
			await expect(options(page)).toHaveCount(3)
			await field.press('Enter')
			await expect(page).toHaveURL(/\/search\?q=dogs$/u)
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

	test('can be turned off by a visitor, in their browser', async ({ page }) => {
		const asked = await stubServer(page)
		await openField(page)

		const setting = page.getByRole('checkbox', { name: 'Search suggestions' })
		await expect(page.locator('astro-island', { has: setting })).not.toHaveAttribute('ssr')
		await setting.uncheck()

		const field = page.getByRole('searchbox', { name: 'Search' })
		await field.fill('cats')
		await page.reload()
		await expect(setting).not.toBeChecked()
		await field.fill('dogs')
		await expect(page.locator('astro-island', { has: setting })).not.toHaveAttribute('ssr')
		await setting.check()
		await page.getByRole('combobox', { name: 'Search' }).fill('birds')
		await expect(options(page)).toHaveCount(3)
		expect(asked).toEqual(['birds'])

		// Turning them on here doesn't outlive turning them off in another tab, which the cookie tells.
		const off = { name: 'sousvide:search-suggestions', value: 'off', url: page.url() }
		await page.context().addCookies([off])
		await page.getByRole('link', { name: 'Sign In', exact: true }).click()
		await expect(page).toHaveURL(/\/signin$/u)
		await expect(page.getByRole('searchbox', { name: 'Search' })).toBeVisible()
	})

	test('can be turned off on the account', async ({ page }) => {
		const setting = await openAccountSetting(page, '10.189.0.1')
		const asked = await stubServer(page)

		await setting.uncheck()
		await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()

		// The account decides, not what this browser remembers.
		await page.context().clearCookies({ name: 'sousvide:search-suggestions' })
		await page.reload()
		await expect(setting).not.toBeChecked()
		await page.getByRole('searchbox', { name: 'Search' }).fill('cats')
		// oxlint-disable-next-line playwright/no-wait-for-timeout -- what is checked is that nothing happens
		await page.waitForTimeout(600)
		expect(asked).toEqual([])
	})

	test('stay off on pages rendered before the choice was saved', async ({ page }) => {
		const setting = await openAccountSetting(page, '10.189.0.2')
		const asked = await stubServer(page)
		const saving = Promise.withResolvers<undefined>()
		const arrival = Promise.withResolvers<undefined>()
		const stale = await page.request.get('/account/recommendations')
		expect(await stale.text()).toContain('data-search-suggestions')

		await page.route('**/api/account/preferences', async (route) => {
			await saving.promise
			await route.continue()
		})
		await page.route('**/account/recommendations', async (route) => {
			await arrival.promise
			await route.fulfill({ response: stale })
		})

		const saved = page.waitForResponse('**/api/account/preferences')
		await setting.uncheck()

		// One page arrives while the choice is being saved.
		await page.getByRole('link', { name: 'Appearance', exact: true }).click()
		await expect(page.getByRole('heading', { name: 'Theme' })).toBeVisible()
		await page.getByRole('searchbox', { name: 'Search' }).fill('cats')
		// oxlint-disable-next-line playwright/no-wait-for-timeout -- what is checked is that nothing happens
		await page.waitForTimeout(600)
		expect(asked).toEqual([])

		// The next one was rendered before that too, but arrives after it.
		await page.getByRole('link', { name: 'Recommendations', exact: true }).click()
		saving.resolve()

		const response = await saved
		expect(response.status()).toBe(200)
		arrival.resolve()
		await expect(page.getByRole('heading', { name: 'Show in recommendations' })).toBeVisible()
		await expect(setting).not.toBeChecked()
		await page.getByRole('searchbox', { name: 'Search' }).fill('dogs')
		// oxlint-disable-next-line playwright/no-wait-for-timeout -- what is checked is that nothing happens
		await page.waitForTimeout(600)
		expect(asked).toEqual([])
	})
})
