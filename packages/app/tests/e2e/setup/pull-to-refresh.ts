import type { CDPSession, Page } from '@playwright/test'

/** Drags a finger from `from` down by `distance` pixels in small steps, the way a thumb would. */
export async function pull(
	client: CDPSession,
	from: { x: number; y: number },
	distance: number,
): Promise<void> {
	await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })

	for (let travelled = 10; travelled <= distance; travelled += 10) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- the finger moves one step after another
		await client.send('Input.dispatchTouchEvent', {
			type: 'touchMove',
			touchPoints: [{ x: from.x, y: from.y + travelled }],
		})
	}

	await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** Points a stylesheet's `display-mode: standalone` queries at the mode the test browser is really in. */
function appMode(css: string): string {
	return css.replaceAll(/display-mode:\s*standalone/gu, 'display-mode: browser')
}

/**
 * Makes a test browser look like the installed app. Chromium can't emulate `display-mode`, and the
 * gate lives in both script (`matchMedia`) and CSS (`@media`), so both are pointed at the mode the
 * test browser is really in: the script's queries and the stylesheets' (linked or inline).
 */
export async function installAsApp(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const real = globalThis.matchMedia.bind(globalThis)

		globalThis.matchMedia = (query) =>
			real(query.replace(/display-mode:\s*standalone/u, 'display-mode: browser'))
	})
	await page.route('**/*', async (route) => {
		const type = route.request().resourceType()

		if (type !== 'document' && type !== 'stylesheet' && type !== 'fetch') {
			await route.continue()

			return
		}

		const response = await route.fetch()
		const contentType = response.headers()['content-type'] ?? ''

		if (!contentType.includes('text/html') && !contentType.includes('text/css')) {
			await route.fulfill({ response })

			return
		}

		// In a page only its `<style>` blocks: the class names that carry the query must stay as they are.

		const text = await response.text()

		const body = contentType.includes('text/css')
			? appMode(text)
			: text.replaceAll(/<style[\s\S]*?<\/style>/gu, appMode)

		await route.fulfill({ response, body })
	})
}

/**
 * Opens the page as the installed app (`display-mode: standalone`) or as a tab in a browser, and
 * counts the router's fetches of it. The persisted indicator carries a mark, so a full reload,
 * which drops it, shows.
 */
export async function open(
	page: Page,
	mode: 'standalone' | 'browser',
): Promise<{ fetches: string[]; client: CDPSession }> {
	const fetches: string[] = []
	const client = await page.context().newCDPSession(page)

	if (mode === 'standalone') {
		await installAsApp(page)
	}

	page.on('request', (request) => {
		// The page, and the watch page a test pretends to have navigated to.
		if (
			request.resourceType() === 'fetch' &&
			['/signin', '/watch'].includes(new URL(request.url()).pathname)
		) {
			fetches.push(request.url())
		}
	})

	await page.goto('/signin')
	await page.locator('#pull-to-refresh').evaluate((indicator) => {
		indicator.dataset.kept = 'true'
	})

	return { fetches, client }
}

/** How many `touchmove` listeners the document has, and whether they block scrolling (non-passive). */
export async function touchMoveListeners(client: CDPSession): Promise<number> {
	const { result } = await client.send('Runtime.evaluate', { expression: 'document' })

	const { listeners } = await client.send('DOMDebugger.getEventListeners', {
		objectId: result.objectId ?? '',
	})

	return listeners.filter(({ type, passive }) => type === 'touchmove' && !passive).length
}

export async function overscrollOfRoot(page: Page): Promise<string> {
	return page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)
}

/**
 * Holds the router's fetch of the sign-up page, so a navigation to it stays in flight for as long as
 * a test wants. `entered` resolves once the fetch is out and held; `signUpFetches` counts them.
 */
export async function holdNavigationToSignUp(page: Page): Promise<{
	entered: PromiseWithResolvers<null>
	held: PromiseWithResolvers<'abort' | null>
	signUpFetches: () => number
}> {
	const entered = Promise.withResolvers<null>()
	const held = Promise.withResolvers<'abort' | null>()
	let count = 0

	await page.route('**/signup', async (route) => {
		if (route.request().resourceType() === 'fetch') {
			count += 1
			entered.resolve(null)

			if ((await held.promise) === 'abort') {
				await route.abort()

				return
			}
		}

		await route.fallback()
	})

	return { entered, held, signUpFetches: () => count }
}

/** Starts the router's navigation to the sign-up page the way a tap on its link does, without touch. */
export async function startNavigationToSignUp(page: Page): Promise<void> {
	await page.evaluate(() => {
		document.querySelector<HTMLAnchorElement>('main a[href^="/signup"]')?.click()
	})
}
