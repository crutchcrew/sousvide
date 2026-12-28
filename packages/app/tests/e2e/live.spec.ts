import { expect, test } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { openSidebar, register } from './setup/helpers'

/** `HTMLMediaElement.HAVE_CURRENT_DATA`, which the test process has no DOM for. */
const HAVE_CURRENT_DATA = 2

test.describe('live page', () => {
	// Registration is limited to three per address, so each test registers from its own one.
	test.beforeEach(async ({ page }) => {
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('a user without subscriptions opens Live from the sidebar and sees the subscribe prompt', async ({
		page,
		baseURL,
	}) => {
		// Fail on any external browser request: the local suite must stay offline.
		await page.route('**/*', async (route) => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(new URL(route.request().url()).origin).toBe(new URL(baseURL!).origin)
			await route.continue()
		})

		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await openSidebar(page)

		const liveLink = page.getByRole('navigation', { name: 'Library' }).getByRole('link', {
			name: 'Live',
			exact: true,
		})

		await expect(liveLink).toBeVisible()
		await liveLink.click()
		await expect(page).toHaveURL(/\/feed\/live$/u)
		await expect(page.getByRole('heading', { name: 'Live', exact: true, level: 1 })).toBeVisible()
		await expect(page.getByRole('heading', { name: 'Subscribe to see who’s live' })).toBeVisible()
		await expect(page.getByRole('link', { name: 'Find channels' })).toHaveAttribute(
			'href',
			'/search',
		)
		await expect(page.getByRole('link', { name: 'Import subscriptions' })).toHaveAttribute(
			'href',
			'/account/data',
		)
		// Nobody is live, so the count pill stays out of the row.
		await expect(page.getByRole('img', { name: /channels? live$/u })).toHaveCount(0)
	})

	test('the old VODs tab redirects to the Live page', async ({ page }) => {
		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/feed/subscriptions/vods')
		await expect(page).toHaveURL(/\/feed\/live$/u)
	})

	test('the sidebar Live badge refreshes only while the sidebar is open', async ({ page }) => {
		// Controls Date.now and setInterval, so the five-minute gap passes without waiting.
		await page.clock.install()

		let calls = 0

		await page.route('**/api/feed/live-count', async (route) => {
			calls += 1
			await route.fulfill({ json: { count: calls === 1 ? 2 : 3 } })
		})

		await register(page, credentialsFactory.build())
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)

		// The sidebar starts closed, so the island renders the badge hidden and uncounted.
		// A hidden badge has no role to query, so the data hook is its handle.
		await expect(page.locator('[data-live-count]')).toBeAttached()
		await page.clock.fastForward('06:00')
		expect(calls).toBe(0)

		await openSidebar(page)
		await expect(page.getByRole('img', { name: '2 channels live' })).toBeVisible()

		await page.clock.fastForward('06:00')
		await expect(page.getByRole('img', { name: '3 channels live' })).toBeVisible()
		expect(calls).toBe(2)

		await page.getByRole('button', { name: 'Menu', exact: true }).click()
		await page.clock.fastForward('06:00')
		expect(calls).toBe(2)
	})

	test('has no replay graph, and End goes back to live @youtube', async ({ page }) => {
		test.setTimeout(180_000)
		// Streams come and go, so the test takes the first one a search finds.
		await page.goto('/search?q=news+live+now')
		await page
			.getByRole('main')
			.getByRole('article')
			.filter({ hasText: /^\s*Live/u })
			.getByRole('link')
			.first()
			.click()

		const player = page.getByRole('region').filter({ has: page.locator('video') })
		const live = player.getByRole('button', { name: 'Live', exact: true })

		// The button is there before the stream has loaded, when the keys don't act yet.
		await expect
			.poll(
				async () =>
					player.locator('video').evaluate((element: HTMLVideoElement) => element.readyState),
				{ timeout: 60_000 },
			)
			.toBeGreaterThan(HAVE_CURRENT_DATA)
		await expect(live).toBeVisible()

		// The "Most replayed" graph is for a video's own times, which a live bar doesn't have.
		await player.getByRole('slider', { name: 'Seek' }).hover()
		await expect(player.locator('[data-player-heatmap]')).toHaveCount(0)

		await page.keyboard.press('Home')
		await expect(player.getByRole('button', { name: 'Go to live' })).toBeVisible()
		await page.keyboard.press('End')
		await expect(live).toBeVisible()
	})
})
