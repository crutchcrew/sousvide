import { test as base, devices, expect, type Page } from '@playwright/test'

import { ownAddress } from './setup/helpers'
import { startOfflineInstance } from './setup/private-session'
import { GONE_VIDEO } from './setup/search-video-link-ids'

const VIDEO = 'linkOpenVdA'

const LINK = `https://www.youtube.com/watch?v=${VIDEO}`

const test = base.extend<object, { origin: string }>({
	origin: [
		// oxlint-disable-next-line eslint/no-empty-pattern -- Playwright requires a destructured argument
		async ({}, use) => {
			const instance = await startOfflineInstance('./tests/e2e/setup/search-video-link-youtube.ts')

			await use(instance.baseURL)
			await instance.stop()
		},
		{ scope: 'worker' },
	],
	baseURL: async ({ origin }, use) => {
		await use(origin)
	},
})

/** Opens the home page; returns the searches, suggestions and videos it asks for later, and the hosts. */
async function openHome(page: Page): Promise<{ asked: string[]; hosts: Set<string> }> {
	const asked: string[] = []
	const hosts = new Set<string>()

	await ownAddress(page)
	await page.goto('/')
	page.on('request', (request) => {
		const { host, pathname, search } = new URL(request.url())

		hosts.add(host)

		if (/^\/(?:search|watch|api\/search\/suggestions)$/u.test(pathname)) {
			asked.push(pathname + search)
		}
	})

	return { asked, hosts }
}

function searchUrl(query: string): string {
	return `/search?${new URLSearchParams({ q: query })}`
}

async function expectVideo(page: Page, url = `/watch?v=${VIDEO}`, id = VIDEO): Promise<void> {
	await expect(page).toHaveURL(url)
	await expect(page.getByRole('heading', { name: `Offline ${id}` })).toBeVisible()
}

test.describe('a video link in the search field', () => {
	for (const { name, link, url } of [
		{ name: 'watch', link: `${LINK}&si=abc`, url: `/watch?v=${VIDEO}` },
		{ name: 'share', link: `youtu.be/${VIDEO}?t=1m30s`, url: `/watch?v=${VIDEO}&t=90` },
		{ name: 'Shorts', link: `https://youtube.com/shorts/${VIDEO}`, url: `/watch?v=${VIDEO}` },
		{ name: 'live', link: `https://youtube.com/live/${VIDEO}`, url: `/watch?v=${VIDEO}` },
		{
			name: 'embed',
			link: `https://www.youtube-nocookie.com/embed/${VIDEO}?start=5`,
			url: `/watch?v=${VIDEO}&t=5`,
		},
	]) {
		test(`opens the video on Enter and not before: ${name}`, async ({ page, origin }) => {
			const { asked, hosts } = await openHome(page)
			const field = page.getByRole('combobox', { name: 'Search' })

			await field.fill(link)
			// oxlint-disable-next-line playwright/no-wait-for-timeout -- what is checked is that nothing happens
			await page.waitForTimeout(600)
			await expect(page).toHaveURL('/')
			expect(asked).toEqual([])

			await field.press('Enter')
			await expectVideo(page, url)
			expect(asked).toEqual([searchUrl(link), url])
			expect([...hosts]).toEqual([new URL(origin).host])

			await page.goBack()
			await expect(page).toHaveURL('/')
		})
	}

	test('opens the video with the button', async ({ page }) => {
		await openHome(page)
		await page.getByRole('combobox', { name: 'Search' }).fill(LINK)
		await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click()
		await expectVideo(page)
	})

	test('opens the video in its playlist', async ({ page }) => {
		await openHome(page)

		// The second video of the stand-in playlist.
		const id = 'tube000002A'
		const field = page.getByRole('combobox', { name: 'Search' })

		await field.fill(`https://www.youtube.com/watch?v=${id}&list=PLlongtube&index=2&t=30s`)
		await field.press('Enter')
		await expectVideo(page, `/watch?v=${id}&list=PLlongtube&t=30`, id)

		const queue = page.getByRole('region', { name: 'Queue' })

		await expect(queue).toContainText('Long tube')
		await expect(queue.locator('[aria-current="true"]')).toHaveAttribute(
			'href',
			`/watch?v=${id}&list=PLlongtube`,
		)
	})

	test('shows the local error for an unavailable video', async ({ page, origin }) => {
		const { asked, hosts } = await openHome(page)
		const link = `https://youtu.be/${GONE_VIDEO}`
		const field = page.getByRole('combobox', { name: 'Search' })

		await field.fill(link)
		await field.press('Enter')
		await expect(page.getByRole('heading', { name: 'Video unavailable' })).toBeVisible()
		expect(asked).toEqual([searchUrl(link), `/watch?v=${GONE_VIDEO}`])
		expect([...hosts]).toEqual([new URL(origin).host])
	})

	for (const { name, query, text = query } of [
		{ name: 'words', query: 'me at the zoo' },
		{ name: 'a link with words', query: `youtu.be/${VIDEO}?t=42 best song` },
		{ name: 'a title that looks like a link', query: 'youtube.com/watch?v=broken' },
		{ name: 'a lookalike host', query: `https://youtube.com.evil.example/watch?v=${VIDEO}` },
		{ name: 'a link behind a backslash', query: `\\${LINK}`, text: LINK },
	]) {
		test(`searches for ${name}`, async ({ page, origin }) => {
			const { hosts } = await openHome(page)
			const field = page.getByRole('combobox', { name: 'Search' })

			await field.fill(query)
			await field.press('Enter')
			await expect(page).toHaveURL(searchUrl(query))
			await expect(page.getByRole('heading', { name: `Results for “${text}”` })).toBeVisible()
			// The stand-in for YouTube titles its video after the query it got.
			await expect(page.getByRole('link', { name: `[${text}]` }).first()).toBeVisible()
			expect([...hosts]).toEqual([new URL(origin).host])
		})
	}

	test.describe('on a phone', () => {
		const { defaultBrowserType: _browser, ...phone } = devices['Pixel 7']

		test.use(phone)

		test.beforeEach(async ({ page }) => {
			await openHome(page)
			await page.getByRole('button', { name: 'Search', exact: true }).tap()
			await page.getByRole('combobox', { name: 'Search' }).fill(LINK)
		})

		test('opens the video on Enter', async ({ page }) => {
			await page.getByRole('combobox', { name: 'Search' }).press('Enter')
			await expectVideo(page)
		})

		test('opens the video with the button', async ({ page }) => {
			await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).tap()
			await expectVideo(page)
		})
	})

	test.describe('without JavaScript', () => {
		test.use({ javaScriptEnabled: false })

		test('opens the video', async ({ page }) => {
			await ownAddress(page)
			await page.goto('/')
			await page.getByRole('searchbox', { name: 'Search' }).fill(LINK)
			await page.getByRole('searchbox', { name: 'Search' }).press('Enter')
			await expectVideo(page)
		})
	})
})
