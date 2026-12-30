import {
	expect,
	type Browser,
	type BrowserContext,
	type Locator,
	type Page,
} from '@playwright/test'

import { playBlack } from './black-stream'
import { openAccountMenu } from './helpers'

/** A browser of its own on the offline instance, whose videos all play the black stream. */
export async function newVisitor(browser: Browser, baseURL: string): Promise<BrowserContext> {
	// Registration is limited to three per address, so each test registers from its own one.
	const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))

	const context = await browser.newContext({
		baseURL,
		extraHTTPHeaders: { 'x-forwarded-for': `10.${first}.${second}.${third}` },
	})

	// The server would ask YouTube for these itself, past the preload.
	await context.route(/\/(?:img|vi|ggpht)\//u, async (route) => route.abort())
	await context.route(/^(?!http:\/\/127\.0\.0\.1:)/u, async (route) => route.abort())
	await playBlack(context, baseURL)

	return context
}

export function indicator(page: Page): Locator {
	return page.getByRole('button', { name: 'Private session', exact: true })
}

export async function startPrivate(page: Page): Promise<void> {
	await openAccountMenu(page)
	await page.getByRole('menuitem', { name: 'Start private session' }).click()
	await expect(indicator(page)).toBeVisible()
}

export async function endPrivate(page: Page): Promise<void> {
	await indicator(page).click()

	const end = page.getByRole('menuitem', { name: 'End private session' })

	// A screen reader opens the menu on this item, and has to read what the session covers too.
	await expect(end).toHaveAccessibleDescription(/This tab is private.+You are not anonymous/u)
	await end.click()
	await expect(indicator(page)).toHaveCount(0)
}

/** Has the video, once it plays its black stream, say it plays and then pauses at exactly `seconds`. */
export async function playTo(page: Page, seconds: number): Promise<void> {
	const video = page.locator('video')

	await expect
		.poll(async () => video.evaluate((element: HTMLVideoElement) => element.played.length))
		.toBeGreaterThan(0)
	await video.evaluate((element: HTMLVideoElement, at) => {
		element.pause()
		element.currentTime = at
		// The element itself stays paused, and one that says so hasn't played.
		Object.defineProperty(element, 'paused', { configurable: true, value: false })
		element.dispatchEvent(new Event('playing'))
		Reflect.deleteProperty(element, 'paused')
		element.dispatchEvent(new Event('pause'))
	}, seconds)
}
