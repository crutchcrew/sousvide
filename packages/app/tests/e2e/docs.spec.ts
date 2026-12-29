import { env } from 'bun'

import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

import {
	cacheControlOf,
	headersOf,
	openAccountMenu,
	register,
	signInAsAdmin,
	statusOf,
} from './setup/helpers'

/* The documentation gate: admins always, everyone with SOUSVIDE_PUBLIC_DOCS=true, nobody else. */
test.describe('documentation at /docs', () => {
	test.describe('on an instance without SOUSVIDE_PUBLIC_DOCS', () => {
		test('an admin opens the documentation from the user menu', async ({ page }) => {
			await signInAsAdmin(page)
			await openAccountMenu(page)
			await page.getByRole('menuitem', { name: 'Documentation' }).click()
			await expect(page).toHaveURL(/\/docs$/u)
			await expect(page.getByText(/^Documentation for v/u)).toBeVisible()
			await page.goto('/docs/install/docker')
			await expect(
				page.getByRole('heading', { level: 1, name: 'Docker and Compose' }),
			).toBeVisible()
			await expect(page.getByRole('link', { name: 'Read the latest docs' })).toBeVisible()

			const markdown = await page.request.get('/docs/install/docker.md')
			expect(markdown.status()).toBe(200)
			expect(markdown.headers()['content-type']).toContain('text/markdown')

			// Admin-only docs must not be stored by a shared cache.
			for (const path of ['/docs', '/llms.txt']) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				expect(await cacheControlOf(page, path)).toBe('private')
			}

			// These two depend on the language of the request, so no cache may store them at all.
			expect(markdown.headers()['cache-control']).toBe('no-store')
			expect(await cacheControlOf(page, '/docs/search.json')).toBe('no-store')

			const llms = await page.request.get('/llms.txt')
			expect(llms.status()).toBe(200)
			expect(await llms.text()).toContain('/docs/install/docker.md')
		})

		/* The interface languages this server adds are in playwright.config.ts. */
		test('German docs open in German, and their links, search and Markdown stay German', async ({
			page,
		}) => {
			await signInAsAdmin(page)
			// No cookie or header names German, so the search index and the Markdown have to be told
			await page.goto('/docs/install/docker?hl=de')

			await expect(page).toHaveTitle('Docker und Compose · Dokumentation · sousvide')
			await expect(page.locator('html')).toHaveAttribute('lang', 'de')
			await expect(
				page.getByRole('heading', { level: 1, name: 'Docker und Compose' }),
			).toBeVisible()
			await expect(page.getByText(/^Du liest die Dokumentation für Version/u)).toBeVisible()
			await expect(page.getByRole('link', { name: 'Zur aktuellen Doku' })).toHaveAttribute(
				'href',
				/\/de\/docs$/u,
			)

			// The website's German pages are under /de/docs; an instance has only /docs
			await expect(page.locator('a[href^="/de/"]')).toHaveCount(0)
			await expect(
				page.getByRole('article').locator('a[href^="/docs/install/reverse-proxy"]').first(),
			).toBeVisible()

			await page.getByRole('button', { name: 'Weitere Seitenaktionen' }).click()

			const markdownUrl = await page
				.getByRole('menuitem', { name: 'Als Markdown anzeigen' })
				.getAttribute('href')

			const markdown = await page.request.get(markdownUrl ?? '')
			expect(markdown.headers()['content-language']).toBe('de')
			expect(await markdown.text()).toContain('# Docker und Compose')
			await page.keyboard.press('Escape')

			await page.keyboard.press('ControlOrMeta+k')
			await page.getByRole('combobox', { name: 'Dokumentation durchsuchen' }).fill('Schnellstart')
			await expect(page.getByRole('option').first()).toHaveAttribute(
				'href',
				'/docs/getting-started/quick-start',
			)
		})

		test('a language without docs reads them in English', async ({ page }) => {
			await signInAsAdmin(page)
			await page.goto('/docs/install/docker?hl=ar')
			await expect(page.locator('html')).toHaveAttribute('lang', 'ar')

			const article = page.getByRole('article')
			await expect(article.getByRole('heading', { name: 'Docker and Compose' })).toBeVisible()
			await expect(article).toHaveAttribute('lang', 'en')
			await expect(article).toHaveCSS('direction', 'ltr')

			const markdown = await page.request.get('/docs/install/docker.md?hl=ar')
			expect(markdown.headers()['content-language']).toBe('en')
		})

		test.describe('for a signed-in user who is not an admin', () => {
			// Registration is limited to three per address, which the other specs use up.
			test.use({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } })

			test('gets a 404 and no menu entry', async ({ page }) => {
				await register(page)
				await page.getByRole('button', { name: 'Skip setup' }).click()
				await openAccountMenu(page)
				await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible()
				await expect(page.getByRole('menuitem', { name: 'Documentation' })).toHaveCount(0)
				await page.keyboard.press('Escape')

				const response = await page.goto('/docs/install/docker')
				expect(response?.status()).toBe(404)
				await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()

				for (const path of ['/docs/install/docker.md', '/docs/search.json', '/llms.txt']) {
					// oxlint-disable-next-line eslint/no-await-in-loop
					expect(await statusOf(page, path)).toBe(404)
				}

				// The hidden page answers exactly like an address nobody serves, headers included.
				expect(await headersOf(page, '/docs')).toEqual(await headersOf(page, '/nonexistent'))
			})
		})

		test('a signed-out visitor is sent to sign in, and machine endpoints answer 401', async ({
			page,
		}) => {
			await page.goto('/docs')
			await expect(page).toHaveURL(/\/signin\?next=%2Fdocs$/u)

			for (const path of ['/docs/install/docker.md', '/docs/search.json', '/llms.txt']) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				expect(await statusOf(page, path)).toBe(401)
			}

			await expect(page.getByRole('link', { name: 'Documentation' })).toHaveCount(0)
		})
	})

	test.describe('on a private instance with SOUSVIDE_PUBLIC_DOCS=true', () => {
		test.use({ baseURL: env.E2E_DOCS_URL })

		test('a signed-out visitor reads the documentation and nothing else', async ({ page }) => {
			await page.goto('/docs')
			await expect(page).toHaveURL(/\/docs$/u)
			await expect(page.getByText(/^Documentation for v/u)).toBeVisible()
			await page.goto('/docs/install/docker')
			await expect(
				page.getByRole('heading', { level: 1, name: 'Docker and Compose' }),
			).toBeVisible()

			for (const path of ['/llms.txt', '/llms-full.txt', '/docs/search.json', '/docs/index.md']) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				expect(await statusOf(page, path)).toBe(200)
			}

			expect(await cacheControlOf(page, '/docs')).not.toBe('private')
			// Its language depends on the request, so a shared cache must not hand it to someone else.
			expect(await cacheControlOf(page, '/docs/index.md')).toBe('no-store')

			// An unknown page is a 404 here, not a redirect to sign in.
			const missing = await page.goto('/docs/no-such-page')
			expect(missing?.status()).toBe(404)
			await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()

			await page.goto('/signin')
			await expect(page.getByRole('link', { name: 'Documentation' })).toBeVisible()

			await page.goto('/watch?v=DLOQOUWmRpI')
			await expect(page).toHaveURL(/\/signin\?next=/u)
			expect(await statusOf(page, '/api/watch/DLOQOUWmRpI?parts=counts')).toBe(401)
		})

		/* WCAG 2.1.4: a bare character must not be a page-wide shortcut, so only ⌘K / Ctrl K opens search. */
		test('search opens with Ctrl K, and a bare slash leaves focus where it was', async ({
			page,
		}) => {
			await page.goto('/docs/install/source')
			// Search is an island: until it hydrates, no key would reach it and the first check would pass vacuously.
			await expect(
				page.locator('astro-island', { has: page.locator('[aria-keyshortcuts]') }),
			).not.toHaveAttribute('ssr')

			const copyPage = page.getByRole('button', { name: 'Copy page' })
			const search = page.getByRole('combobox', { name: 'Search documentation' })

			await copyPage.focus()
			await page.keyboard.press('/')
			await expect(copyPage).toBeFocused()
			await expect(page.getByRole('dialog')).toHaveCount(0)

			await page.keyboard.press('ControlOrMeta+k')
			await expect(search).toBeFocused()

			await page.keyboard.type('docker/compose')
			await expect(search).toHaveValue('docker/compose')
		})

		/* WCAG 2.5.3: a speech-control user says what they see, so the close button's name must contain "Esc". */
		test('the search close button is named by its visible text and closes the dialog', async ({
			page,
		}) => {
			await page.goto('/docs/install/source')
			await expect(
				page.locator('astro-island', { has: page.locator('[aria-keyshortcuts]') }),
			).not.toHaveAttribute('ssr')

			const dialog = page.getByRole('dialog', { name: 'Search documentation' })
			const close = dialog.getByRole('button').filter({ has: page.locator('kbd') })

			await page.keyboard.press('ControlOrMeta+k')
			await expect(dialog).toBeVisible()

			// The rule is experimental in axe, so it only runs when named.
			const audit = await new AxeBuilder({ page })
				.include('dialog[open]')
				.withRules(['label-content-name-mismatch', 'button-name'])
				.analyze()

			expect(audit.violations).toEqual([])
			await expect(close).toHaveAccessibleName(/Close.*\bEsc\b/u)

			await close.click()
			await expect(dialog).toBeHidden()

			await page.keyboard.press('ControlOrMeta+k')
			await expect(dialog).toBeVisible()
			await page.keyboard.press('Escape')
			await expect(dialog).toBeHidden()
		})
	})
})
