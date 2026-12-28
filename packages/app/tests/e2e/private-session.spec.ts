import { expect, test, type BrowserContext, type Page } from '@playwright/test'

import { playBlack } from './setup/black-stream'
import { openAccountMenu } from './setup/helpers'
import {
	FEED_VIDEO,
	OTHER_VIDEO,
	progressOf,
	records,
	SEEN_VIDEO,
	signUp,
	startOfflineInstance,
} from './setup/private-session'

function indicator(page: Page) {
	return page.getByRole('button', { name: 'Private session', exact: true })
}

async function startPrivate(page: Page): Promise<void> {
	await openAccountMenu(page)
	await page.getByRole('menuitem', { name: 'Start private session' }).click()
	await expect(indicator(page)).toBeVisible()
}

async function endPrivate(page: Page): Promise<void> {
	await indicator(page).click()

	const end = page.getByRole('menuitem', { name: 'End private session' })

	// A screen reader opens the menu on this item, and has to read what the session covers too.
	await expect(end).toHaveAccessibleDescription(/This tab is private.+You are not anonymous/u)
	await end.click()
	await expect(indicator(page)).toHaveCount(0)
}

/** Has the video, once it plays its black stream, say it plays and then pauses at exactly `seconds`. */
async function playTo(page: Page, seconds: number): Promise<void> {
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

/** Opens the feed video by its card, as a viewer does. */
async function openFromFeed(page: Page): Promise<void> {
	await page.getByRole('link', { name: `Offline ${FEED_VIDEO}` }).click()
	await expect(page.locator('video')).toBeAttached()
}

async function goHome(page: Page): Promise<void> {
	await page.getByRole('link', { name: 'Home', exact: true }).first().click()
	await expect(page.locator('[data-feed-grid]')).toBeVisible()
}

test.describe('private session', () => {
	let instance: Awaited<ReturnType<typeof startOfflineInstance>>

	let context: BrowserContext

	let page: Page

	test.beforeAll(async () => {
		instance = await startOfflineInstance()
	})

	test.afterAll(async () => {
		await instance.stop()
	})

	test.beforeEach(async ({ browser }) => {
		// Registration is limited to three per address, so each test registers from its own one.
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))

		context = await browser.newContext({
			baseURL: instance.baseURL,
			extraHTTPHeaders: { 'x-forwarded-for': `10.${first}.${second}.${third}` },
		})
		// The server would ask YouTube for these itself, past the preload.
		await context.route(/\/(?:img|vi|ggpht)\//u, async (route) => route.abort())
		await context.route(/^(?!http:\/\/127\.0\.0\.1:)/u, async (route) => route.abort())
		await playBlack(context, instance.baseURL)
		page = await context.newPage()
	})

	test.afterEach(async () => {
		await context.close()
	})

	test('records nothing from the feed, playback, search or a reload, and the account records again after', async () => {
		const userId = await signUp(page, instance.database)

		await expect.poll(() => records(instance.database, userId).impressions).toBeGreaterThan(0)
		await startPrivate(page)

		const before = records(instance.database, userId)

		await goHome(page)
		await openFromFeed(page)
		await expect(indicator(page)).toBeVisible()
		await playTo(page, 42)
		await page.reload()
		await expect(indicator(page)).toBeVisible()
		await playTo(page, 50)
		await page.goto(`/watch?v=${SEEN_VIDEO}`)
		await playTo(page, 60)
		await page.goto('/results?search_query=offline')
		await expect(page.getByRole('link', { name: 'Offline search result' }).first()).toBeVisible()
		await expect(indicator(page)).toBeVisible()
		await goHome(page)
		await endPrivate(page)
		expect(records(instance.database, userId)).toEqual(before)

		// The feed on screen was loaded in the session, so its click is no one's.
		await openFromFeed(page)
		await playTo(page, 12)
		await expect.poll(() => progressOf(instance.database, userId, FEED_VIDEO)).toBe(12)

		// Whatever the session had still under way would have arrived before that.
		const after = records(instance.database, userId)

		expect(after.tables.feed_events).toEqual(before.tables.feed_events)
		expect(after.totals).toEqual(before.totals)
		expect(after.entries).toEqual(expect.arrayContaining(before.entries))
		expect(after.entries).toHaveLength(before.entries.length + 1)
	})

	test('what started in the session stays out after it ends', async () => {
		const userId = await signUp(page, instance.database)

		await expect.poll(() => records(instance.database, userId).impressions).toBeGreaterThan(0)
		await startPrivate(page)

		const before = records(instance.database, userId)
		const release = Promise.withResolvers<true>()

		// A feed asked for in the session, which the server renders after it.
		await page.route('**/partials/home-feed?*', async (route) => {
			await release.promise
			await route.continue()
		})
		await page.reload()
		await endPrivate(page)
		release.resolve(true)
		await expect(page.locator('[data-feed-grid]')).toBeVisible()
		expect(records(instance.database, userId)).toEqual(before)

		// A video that played in the session, and is paused, hidden and left after it.
		await startPrivate(page)
		await page.goto(`/watch?v=${OTHER_VIDEO}`)
		await playTo(page, 20)
		await endPrivate(page)
		await playTo(page, 40)
		await page.evaluate(() => {
			globalThis.dispatchEvent(new Event('pagehide'))
		})
		await page.goto(`/watch?v=${FEED_VIDEO}`)
		await playTo(page, 12)
		await expect.poll(() => progressOf(instance.database, userId, FEED_VIDEO)).toBe(12)
		expect(progressOf(instance.database, userId, OTHER_VIDEO)).toBeUndefined()
	})

	test('a session started during a video saves what was offered before it, and nothing after', async () => {
		const userId = await signUp(page, instance.database)

		await page.goto(`/watch?v=${SEEN_VIDEO}`)
		await playTo(page, 45)
		await expect.poll(() => progressOf(instance.database, userId, SEEN_VIDEO)).toBe(45)

		const release = Promise.withResolvers<true>()
		const held = page.waitForRequest((request) => request.postData() === '{"progress":70}')

		// One position on its way when the session starts, and one that waits behind it.
		await page.route('**/api/watch/*', async (route) => {
			if (route.request().method() === 'PATCH') {
				await release.promise
			}

			await route.fallback()
		})
		await playTo(page, 70)
		await held
		await playTo(page, 90)
		// And where it is by then, which the player has not offered yet.
		await page.locator('video').evaluate((video: HTMLVideoElement) => {
			video.currentTime = 100
		})
		await startPrivate(page)
		await playTo(page, 120)
		release.resolve(true)
		await expect.poll(() => progressOf(instance.database, userId, SEEN_VIDEO)).toBe(90)
		await goHome(page)
		await endPrivate(page)
		await openFromFeed(page)
		await playTo(page, 12)
		await expect.poll(() => progressOf(instance.database, userId, FEED_VIDEO)).toBe(12)
		expect(progressOf(instance.database, userId, SEEN_VIDEO)).toBe(90)
	})

	test('another tab of the account is in normal mode and keeps recording', async () => {
		const userId = await signUp(page, instance.database)

		await startPrivate(page)

		const other = await context.newPage()

		await other.goto(`/watch?v=${OTHER_VIDEO}`)
		await playTo(other, 33)
		await expect.poll(() => progressOf(instance.database, userId, OTHER_VIDEO)).toBe(33)
		await expect(indicator(other)).toHaveCount(0)
		await expect(indicator(page)).toBeVisible()
	})

	test('watch history that was off is still off after the session', async () => {
		const userId = await signUp(page, instance.database)

		const response = await page.request.patch('/api/account/preferences', {
			data: { watchHistory: false },
			headers: { origin: instance.baseURL },
		})

		expect(response.status()).toBe(200)
		await startPrivate(page)
		await endPrivate(page)

		const before = records(instance.database, userId)

		await page.goto(`/watch?v=${OTHER_VIDEO}`)
		await playTo(page, 20)
		await goHome(page)
		expect(records(instance.database, userId)).toEqual(before)
	})

	test('a guest’s video that comes back from the back/forward cache into a session stops saving', async () => {
		async function savedPosition() {
			const position = await page.evaluate(
				(id) =>
					Object.values(localStorage)
						.map((value) => new RegExp(`"${id}":(?<seconds>[\\d.]+)`, 'u').exec(`${value}`))
						.find((match) => match !== null)?.groups?.seconds,
				OTHER_VIDEO,
			)

			return position
		}

		await page.goto(`/watch?v=${OTHER_VIDEO}`)
		await playTo(page, 20)
		await expect.poll(savedPosition).toBe('20')

		// Chromium keeps no page here, so this is what a restored one sees: the tab's flag, then `pageshow`.
		await page.evaluate(() => {
			sessionStorage.setItem('sousvide_private', 'on')
			globalThis.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
		})
		await expect(indicator(page)).toBeVisible()
		await playTo(page, 60)
		await page.evaluate(() => {
			globalThis.dispatchEvent(new Event('pagehide'))
		})
		expect(await savedPosition()).toBe('20')
	})

	test('the session stays with the tab through sign-out and another account', async () => {
		await signUp(page, instance.database)
		await startPrivate(page)
		await openAccountMenu(page)
		await page.getByRole('menuitem', { name: 'Sign out' }).click()
		await expect(page.getByRole('link', { name: 'Sign In', exact: true })).toBeVisible()
		await page.goto(`/watch?v=${OTHER_VIDEO}`)
		await expect(indicator(page)).toBeVisible()
		await playTo(page, 20)
		// A guest's positions stay in the browser: none was kept.
		expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(OTHER_VIDEO)

		const userId = await signUp(page, instance.database)

		await expect(indicator(page)).toBeVisible()
		await expect(page.locator('[data-feed-grid]')).toBeVisible()
		await page.goto(`/watch?v=${OTHER_VIDEO}`)
		await playTo(page, 20)
		await goHome(page)
		await endPrivate(page)
		await openFromFeed(page)
		await playTo(page, 12)
		await expect.poll(() => progressOf(instance.database, userId, FEED_VIDEO)).toBe(12)
		expect(progressOf(instance.database, userId, OTHER_VIDEO)).toBeUndefined()
	})
})
