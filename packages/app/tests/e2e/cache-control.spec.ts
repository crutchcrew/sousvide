import { env } from 'bun'

import { expect, test, type Page } from '@playwright/test'

import { signInAsAdmin } from './setup/helpers'

/* Pages and fragments that render the signed-in viewer's account, history, subscriptions or feed. */
const PERSONAL = [
	'/',
	'/account',
	'/account/security',
	'/feed/history',
	'/feed/subscriptions?tab=latest',
	'/partials/home-feed',
]

/** The status, type and `Cache-Control` of a GET with the page's cookies. */
async function policyOf(page: Page, path: string) {
	const response = await page.request.get(path, { headers: { Accept: 'text/html' } })
	const headers = response.headers()

	return {
		path,
		status: response.status(),
		type: headers['content-type']?.split(';')[0],
		cacheControl: headers['cache-control'],
	}
}

/** The sidebar's server island and a bundled script, as the home page links them. */
async function linkedFromHome(page: Page): Promise<{ island: string; asset: string }> {
	const home = await page.request.get('/')
	const html = await home.text()

	const island = /href="(?<url>\/_server-islands\/SidebarSubscriptions[^"]*)"/u.exec(html)?.groups
		?.url

	const asset = /"(?<url>\/_astro\/[^"]+\.js)"/u.exec(html)?.groups?.url

	expect(island).toBeDefined()
	expect(asset).toBeDefined()

	return { island: island?.replaceAll('&amp;', '&') ?? '', asset: asset ?? '' }
}

/* No cache may keep a page rendered for its viewer; a route's own policy and static assets keep theirs. */
test.describe('page cache policy', () => {
	for (const [instance, baseURL] of [
		['main', undefined],
		['docs', env.E2E_DOCS_URL],
	] as const) {
		const access = instance === 'main' ? 'public' : 'private'

		test.describe(`on a ${access} instance`, () => {
			test.use({ baseURL })

			test('every page and fragment rendered for a signed-in user is no-store', async ({
				page,
			}) => {
				await signInAsAdmin(page, instance)

				const { island } = await linkedFromHome(page)
				const paths = [...PERSONAL, island]

				expect(await Promise.all(paths.map(async (path) => policyOf(page, path)))).toEqual(
					paths.map((path) => ({ path, status: 200, type: 'text/html', cacheControl: 'no-store' })),
				)
			})

			test('a static asset negotiates compression and keeps its cache', async ({ page }) => {
				await signInAsAdmin(page, instance)
				const { asset } = await linkedFromHome(page)

				await Promise.all(
					['br', 'gzip', ''].map(async (encoding) => {
						const headers = { 'Accept-Encoding': encoding }
						const response = await page.request.get(asset, { headers })
						expect(response.status()).toBe(200)
						expect(response.headers()['content-encoding']).toBe(encoding || undefined)
						expect(response.headers()['content-type']).toContain('javascript')
						expect(response.headers().vary).toContain('Accept-Encoding')
						expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable')

						const cached = await page.request.get(asset, {
							headers: { ...headers, 'If-None-Match': response.headers().etag },
						})

						expect(cached.status()).toBe(304)
					}),
				)
			})

			test('an anonymous page is no-store, as it renders the visitor cookies', async ({ page }) => {
				expect(await policyOf(page, '/signin')).toEqual({
					path: '/signin',
					status: 200,
					type: 'text/html',
					cacheControl: 'no-store',
				})
			})
		})
	}

	test('admin-only documentation keeps its private policy', async ({ page }) => {
		await signInAsAdmin(page)

		expect(await policyOf(page, '/docs')).toEqual({
			path: '/docs',
			status: 200,
			type: 'text/html',
			cacheControl: 'private',
		})
	})
})
