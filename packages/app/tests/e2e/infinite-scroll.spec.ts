import { env } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, test, type Page } from '@playwright/test'
import { generateNKeysBetween } from 'fractional-indexing'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

const CHANNEL_ID = 'UCInfiniteScrollE2eTest0'

const DAY = 86_400_000

/** Rows of one page of the history and of a playlist. */
const PAGE = 50

const HISTORY = '#history-list li'

const PLAYLIST = '#playlist-list > li'

function videoIdAt(index: number): string {
	// The last character of an id is one of sixteen.
	return `scroll${`${index}`.padStart(4, '0')}A`
}

/**
 * Registers a user with `count` videos in the history, forty a day, and in a public playlist, whose
 * id it returns. Every video has fresh details, so nothing sends the server to YouTube.
 */
async function signUpWithVideos(page: Page, count: number): Promise<string> {
	const testUser = credentialsFactory.build()

	await register(page, testUser)
	await page.getByRole('button', { name: 'Skip setup' }).click()
	await expect(page).toHaveURL(/\/$/u)

	using db = new Database(env.E2E_DATABASE_PATH)
	const now = Date.now()

	const user = db
		.query<{ id: string }, [string]>('select id from users where username = ?')
		.get(testUser.username)

	const userId = user?.id ?? ''
	const playlistId = `s${userId.slice(1)}`
	const ranks = generateNKeysBetween(null, null, count)

	db.transaction(() => {
		db.query(
			'insert or ignore into channels (id, title, deleted, createdAt, refreshedAt) values (?, ?, 0, ?, ?)',
		).run(CHANNEL_ID, 'Infinite scroll', now, now)
		db.query(
			"insert into playlists (id, userId, title, privacy, createdAt, updatedAt) values (?, ?, 'Long', 'public', ?, ?)",
		).run(playlistId, userId, now, now)

		for (const [index, rank] of ranks.entries()) {
			const id = videoIdAt(index)

			db.query(
				`insert or ignore into videos (id, channelId, title, type, duration, publishedAt, updatedAt)
				 values (?, ?, ?, 'video', 600, ?, ?)`,
			).run(id, CHANNEL_ID, `Scroll ${index}`, now, now)
			db.query(
				'insert or ignore into video_details (videoId, description, fetchedAt) values (?, ?, ?)',
			).run(id, '', now)

			for (const list of [`HL${userId}`, playlistId]) {
				db.query(
					'insert into playlist_videos (playlistId, videoId, rank, addedAt) values (?, ?, ?, ?)',
				).run(list, id, rank, now - Math.floor(index / 40) * DAY)
			}
		}
	})()

	return playlistId
}

/** The ids of the rows, top to bottom. */
async function rowIds(page: Page, rows: string): Promise<string[]> {
	const ids = await page
		.locator(rows)
		.evaluateAll((items) =>
			items.map((item) => (item instanceof HTMLElement ? (item.dataset.videoId ?? '') : '')),
		)

	return ids
}

function firstIds(count: number): string[] {
	return Array.from({ length: count }, (_, index) => videoIdAt(index))
}

async function scrollToCount(page: Page, rows: string, count: number): Promise<void> {
	await expect(async () => {
		await page.locator(rows).last().scrollIntoViewIfNeeded()
		await expect(page.locator(rows)).toHaveCount(count, { timeout: 1000 })
	}).toPass()
}

/** Answers `/watch` with a page that needs no YouTube, for a trip from a list and back. */
async function stubWatchPage(page: Page): Promise<void> {
	await page.route('**/watch?*', async (route) => {
		const response = await route.fetch({
			url: new URL('/feed/playlists', route.request().url()).href,
		})

		await route.fulfill({ response })
	})
}

test.describe('infinite scroll', () => {
	test.beforeEach(async ({ page }) => {
		// Registration is limited to three per address, so each test registers from its own one.
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('history loads on scroll, and back from a video returns to its row', async ({ page }) => {
		await signUpWithVideos(page, 120)
		await stubWatchPage(page)

		const partials: string[] = []

		page.on('request', (request) => {
			if (request.url().includes('/partials/history')) {
				partials.push(request.url())
			}
		})
		await page.goto('/feed/history')
		await expect(page.locator(HISTORY)).toHaveCount(PAGE)
		expect(partials).toEqual([])

		await scrollToCount(page, HISTORY, 120)
		expect(await rowIds(page, HISTORY)).toEqual(firstIds(120))
		expect(partials).toHaveLength(2)
		await expect(page).toHaveURL(/\/feed\/history$/u)
		await expect(page.getByRole('link', { name: 'Older' })).toHaveCount(0)

		// Forty videos a day: both page boundaries split one.
		const days = await page.locator('#history-list h2').allTextContents()

		expect(days.map((day) => day.trim()).slice(0, 2)).toEqual(['Today', 'Yesterday'])
		expect(new Set(days).size).toBe(3)

		const row = page.locator(HISTORY).filter({ hasText: /Scroll 77$|Scroll 77\D/u })

		await row.evaluate((element) => {
			element.scrollIntoView({ block: 'center' })
		})

		const before = await row.boundingBox()

		await row.getByRole('link', { name: 'Scroll 77' }).click()
		await expect(page).toHaveURL(/\/watch\?/u)
		await expect(page.locator('#history-list')).toHaveCount(0)

		await page.goBack()
		await expect(page.locator(HISTORY)).toHaveCount(120)
		await expect(row).toBeInViewport()

		const after = await row.boundingBox()

		expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2)

		// A restored row still removes.
		await expect(async () => {
			await row.getByRole('button', { name: 'Remove from history' }).click()
			await expect(page.locator(HISTORY)).toHaveCount(119, { timeout: 1000 })
		}).toPass()

		await page.reload()
		await expect(page.locator('#history-list')).toBeVisible()
		await expect(page.locator(HISTORY)).not.toHaveCount(119)
	})

	test('stops after five pages, then each click loads one', async ({ page }) => {
		await signUpWithVideos(page, 7 * PAGE + 1)
		await stubWatchPage(page)
		await page.goto('/feed/history')

		const older = page.getByRole('link', { name: 'Older' })

		await scrollToCount(page, HISTORY, 6 * PAGE)
		await older.scrollIntoViewIfNeeded()
		await expect(older).toHaveAttribute('data-load-more', 'click')

		await page.getByRole('link', { name: 'Scroll 299', exact: true }).click()
		await expect(page).toHaveURL(/\/watch\?/u)
		await page.goBack()
		await expect(page.locator(HISTORY)).toHaveCount(6 * PAGE)

		await older.focus()
		await page.keyboard.press('Enter')
		await expect(page.locator(HISTORY)).toHaveCount(7 * PAGE)
		await expect(page.locator(HISTORY).nth(6 * PAGE)).toBeFocused()
		await expect(page.getByText('50 more results')).toHaveAttribute('role', 'status')
		await expect(page).toHaveURL(/\/feed\/history$/u)
	})

	test('a refused page leaves the link, which navigates', async ({ page }) => {
		await signUpWithVideos(page, 60)

		let refusals = 0

		await page.route('**/partials/history?*', async (route) => {
			refusals += 1
			await route.fulfill({ status: 429, body: '' })
		})
		await page.goto('/feed/history')

		const refused = page.waitForResponse('**/partials/history?*')
		const older = page.getByRole('link', { name: 'Older' })

		await older.scrollIntoViewIfNeeded()
		await refused
		await expect(page.locator('#history-list')).not.toHaveAttribute('aria-busy')
		await older.click()

		await expect(page).toHaveURL(/\/feed\/history\?cursor=/u)
		await expect(page.locator(HISTORY)).toHaveCount(10)
		expect(refusals).toBe(1)
	})

	test('a row moves across a page boundary of a playlist, and Back shows a newer order', async ({
		page,
	}) => {
		const playlistId = await signUpWithVideos(page, 60)
		const moves = `/api/playlists/${playlistId}/videos`

		await stubWatchPage(page)
		await page.goto(`/playlist?list=${playlistId}`)
		await scrollToCount(page, PLAYLIST, 60)

		const moving = page.waitForResponse((response) => response.request().method() === 'PATCH')

		await page.getByRole('button', { name: 'Reorder Scroll 50' }).focus()
		await page.keyboard.press('ArrowUp')

		const moved = await moving

		expect(moved.request().postDataJSON()).toEqual({ after: videoIdAt(48) })
		await page.getByRole('link', { name: 'Scroll 50', exact: true }).click()
		await expect(page.locator(PLAYLIST)).toHaveCount(0)

		// As another tab would: nothing on this page says so.
		await page.request.patch(`${moves}/${videoIdAt(5)}`, {
			data: { after: null },
			headers: { origin: new URL(page.url()).origin },
		})
		await page.goBack()
		await expect(page.locator(PLAYLIST).first()).toHaveAttribute('data-video-id', videoIdAt(5))
	})

	test('a list kept for one account is not shown to the next', async ({ page }) => {
		const playlistId = await signUpWithVideos(page, 120)

		await page.goto(`/playlist?list=${playlistId}`)
		await scrollToCount(page, PLAYLIST, 120)

		const partial = await page.request.get('/partials/history?cursor=x&viewer=guest')

		expect(partial.status()).toBe(409)
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/feed/playlists"]')?.click()
		})
		await expect(page).toHaveURL(/\/feed\/playlists$/u)
		await page.context().clearCookies()
		await page.goBack()

		// The playlist is public, so the visitor who is signed out now sees it, without the owner's rows.
		await expect(page.locator(PLAYLIST).first()).toBeVisible()
		await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0)
		await expect(page.getByRole('button', { name: /Reorder/u })).toHaveCount(0)

		const anonymous = await page.request.get('/partials/history?cursor=x&viewer=guest')

		expect(anonymous.status()).toBe(401)
	})

	test('without JavaScript the link is a page of its own', async ({ page, browser, baseURL }) => {
		await signUpWithVideos(page, 60)

		const context = await browser.newContext({
			baseURL,
			javaScriptEnabled: false,
			storageState: await page.context().storageState(),
		})

		const plain = await context.newPage()

		await plain.goto('/feed/history')
		await expect(plain.locator(HISTORY)).toHaveCount(PAGE)
		await plain.getByRole('link', { name: 'Older' }).click()
		await expect(plain).toHaveURL(/\/feed\/history\?cursor=/u)
		expect(await rowIds(plain, HISTORY)).toEqual(firstIds(60).slice(PAGE))
		await context.close()
	})
})
