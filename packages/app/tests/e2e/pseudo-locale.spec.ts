import { expect, test, type Page } from '@playwright/test'

/*
 * Reads pages in the test-only language `en-XA`, where every message is accented and longer than in English
 * (src/server/i18n/pseudo-locales.ts). Plain letters are text that isn't in the catalog.
 */

const WIDTHS = [375, 768, 1440]

interface CoveredPage {
	path: string
	/** Parts of the page that are still hard-coded English, as selectors. Delete one when its text moves to the catalog. */
	untranslated: string[]
}

/* Add a page when its text moves to the catalog. */
const PAGES: CoveredPage[] = [
	{
		path: '/no-such-page',
		// The app shell: #62
		untranslated: ['[data-slot="header"]', 'footer > div'],
	},
]

/** Opens a page in a test-only language. The cookie reaches server islands and `/partials/` too, unlike `?hl=`. */
async function openIn(page: Page, locale: 'en-XA' | 'en-XB', path: string): Promise<void> {
	await page.goto('/healthz')
	const { origin } = new URL(page.url())
	await page.context().addCookies([{ name: 'sousvide:locale', value: locale, url: origin }])
	await page.goto(path)
	await expect(page.locator('html')).toHaveAttribute('lang', locale)
	await expect(page.locator('astro-island[ssr]')).toHaveCount(0)
}

/** The visible texts and labels with plain letters, outside values, `data-upstream` and the `untranslated` parts. */
async function hardCodedTexts(page: Page, untranslated: string[] = []): Promise<string[]> {
	const texts = await page.evaluate(
		(ignored) => {
			// Mark the title of a page named after a video too: `<title data-upstream>`
			const found =
				document.querySelector('title')?.matches(ignored) === true ? [] : [document.title]

			for (const element of document.querySelectorAll('body, body *')) {
				// An option has no box of its own
				let box = element.closest('select') ?? element

				// Nor has an element with `display: contents`, but its text shows
				while (box.parentElement !== null && getComputedStyle(box).display === 'contents') {
					box = box.parentElement
				}

				if (
					element.closest(ignored) !== null ||
					!box.checkVisibility({ visibilityProperty: true })
				) {
					continue
				}

				for (const node of element.childNodes) {
					if (node.nodeType === Node.TEXT_NODE) {
						found.push(node.textContent ?? '')
					}
				}

				for (const name of [
					'alt',
					'aria-description',
					'aria-label',
					'aria-valuetext',
					'placeholder',
					'title',
				]) {
					found.push(element.getAttribute(name) ?? '')
				}

				if (element.matches('input:is([type="button"], [type="reset"], [type="submit"])')) {
					found.push(element.getAttribute('value') ?? '')
				}
			}

			return found.map((text) => text.trim())
		},
		['[data-upstream]', ...untranslated].join(', '),
	)

	return texts.filter((text) =>
		/[A-Za-z]/u.test(text.replaceAll(/\u2068.*?\u2069/gsu, '').replaceAll('sousvide', '')),
	)
}

/** How many pixels the page runs past the end of the screen, counting what `body` and `main` clip. */
async function horizontalOverflow(page: Page): Promise<number> {
	return page.evaluate(() => {
		const style = document.createElement('style')
		style.textContent = 'html, body, main { overflow-x: visible !important }'
		document.head.append(style)

		const { scrollWidth, clientWidth } = document.documentElement
		style.remove()

		return scrollWidth - clientWidth
	})
}

test.describe('interface text', () => {
	for (const { path, untranslated } of PAGES) {
		for (const width of WIDTHS) {
			test(`${path} at ${width} px has no hard-coded text and fits the screen`, async ({
				page,
			}) => {
				await page.setViewportSize({ width, height: 900 })
				await openIn(page, 'en-XA', path)

				expect.soft(await hardCodedTexts(page, untranslated)).toEqual([])
				expect(await horizontalOverflow(page), 'overflow in pixels').toBe(0)
			})
		}
	}

	test('the check finds hard-coded text and overflow, and skips values and text from YouTube', async ({
		page,
	}) => {
		await openIn(page, 'en-XA', '/no-such-page')

		await page.locator('main').evaluate((main) => {
			main.innerHTML = `
				<p>Plain text</p>
				<p>[Ƀý \u2068A channel\u2069] and more</p>
				<div style="display: contents">Plain contents</div>
				<button aria-label="Plain label" title="Plain tooltip"></button>
				<input placeholder="Plain placeholder" />
				<input type="submit" value="Plain button" />
				<select><option>Plain option</option></select>
				<img alt="Plain picture" />
				<div role="slider" aria-valuetext="Plain value"></div>
				<p>[Ƀý \u2068A channel\u2069]</p>
				<p>1:23 · sousvide</p>
				<h3 data-upstream><a title="A video">A video</a></h3>
				<p hidden>Hidden</p>
				<div style="width: 2000px">[ŵíďé]</div>
			`
		})

		expect(await hardCodedTexts(page, ['[data-slot="header"]', 'footer'])).toEqual([
			'Plain text',
			'[Ƀý \u2068A channel\u2069] and more',
			'Plain contents',
			'Plain label',
			'Plain tooltip',
			'Plain placeholder',
			'Plain button',
			'Plain option',
			'Plain picture',
			'Plain value',
		])
		expect(await horizontalOverflow(page)).toBeGreaterThan(0)
	})

	test('the mirrored language lays the page out right to left', async ({ page }) => {
		await openIn(page, 'en-XB', '/no-such-page')

		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(/\u202E\S+\u202C/u)
		expect(await horizontalOverflow(page)).toBe(0)
	})
})
