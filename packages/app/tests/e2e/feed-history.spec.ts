import { serve, spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { expect, test, type Page } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

const channelId = 'UCFeedHistoryTestChannel'

const videoId = 'feedHistryA'

/** The user's home feed rows and how many were opened, and the instance-wide daily totals. */
interface Recorded {
	rows: number
	opened: number
	impressions: number
	clicks: number
}

function recorded(databasePath: string, userId: string): Recorded {
	using db = new Database(databasePath)
	db.run('PRAGMA busy_timeout = 5000;')

	const personal = db
		.query<{ rows: number; opened: number }, [string]>(
			'select count(*) as rows, count(clickedAt) as opened from feed_events where userId = ?',
		)
		.get(userId)

	const daily = db
		.query<{ impressions: number; clicks: number }, []>(
			'select coalesce(sum(impressions), 0) as impressions, coalesce(sum(clicks), 0) as clicks from feed_metrics_daily',
		)
		.get()

	return {
		rows: personal?.rows ?? 0,
		opened: personal?.opened ?? 0,
		impressions: daily?.impressions ?? 0,
		clicks: daily?.clicks ?? 0,
	}
}

/** Runs `visit` against a dedicated instance so instance-wide `feed_metrics_daily` totals never race with parallel workers. */
async function withIsolatedServer(
	visit: (origin: string, databasePath: string) => Promise<void>,
): Promise<void> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	const origin = `http://127.0.0.1:${port}`
	const dir = await mkdtemp(join(tmpdir(), 'sousvide-feed-history-'))
	const databasePath = join(dir, 'test.db')

	const server = spawn([execPath, './src/start.ts'], {
		env: {
			SOUSVIDE_HOST: '127.0.0.1',
			SOUSVIDE_PORT: `${port}`,
			SOUSVIDE_DATABASE_PATH: databasePath,
			SOUSVIDE_ACCESS: 'public',
			SOUSVIDE_REGISTRATION: 'open',
			SOUSVIDE_TRUST_PROXY: '127.0.0.1',
		},
	})

	try {
		await expect(async () => {
			const response = await fetch(`${origin}/healthz`)

			expect(response.ok).toBe(true)
		}).toPass({ timeout: 30_000 })
		await visit(origin, databasePath)
	} finally {
		server.kill('SIGKILL')
		await server.exited
		await rm(dir, { recursive: true, force: true })
	}
}

async function setWatchHistory(page: Page, origin: string, on: boolean): Promise<void> {
	const response = await page.request.patch(`${origin}/api/account/preferences`, {
		data: { watchHistory: on, savePlayerPosition: on },
		headers: { origin },
	})

	expect(response.status()).toBe(200)
}

/** Loads the home feed the way the home page does, and checks it still shows the video. */
async function loadFeed(page: Page, origin: string): Promise<void> {
	const response = await page.request.get(`${origin}/partials/home-feed`)

	expect(response.status()).toBe(200)
	expect(await response.text()).toContain(`/watch?v=${videoId}`)
}

/** Opens the video from the feed: the beacon the home page sends on a click. */
async function clickFeed(page: Page, origin: string): Promise<void> {
	const response = await page.request.post(`${origin}/api/feed/click`, {
		data: { videoId },
		headers: { origin },
	})

	expect(response.status()).toBe(204)
}

async function clearHistory(page: Page, origin: string): Promise<void> {
	const response = await page.request.delete(`${origin}/api/playlists/HL/videos`, {
		headers: { origin },
	})

	expect(response.status()).toBe(204)
}

test.describe('home feed learning and watch history', () => {
	test('with history off the feed saves nothing, and clearing history erases what it kept', async ({
		browser,
	}) => {
		await withIsolatedServer(async (origin, databasePath) => {
			const context = await browser.newContext({ baseURL: origin })
			const page = await context.newPage()

			try {
				const testUser = credentialsFactory.build()
				await register(page, testUser)
				await page.getByRole('button', { name: 'Skip setup' }).click()
				await expect(page).toHaveURL(/\/$/u)

				const userId = (() => {
					using db = new Database(databasePath)
					db.run('PRAGMA busy_timeout = 5000;')

					const user = db
						.query<{ id: string }, [string]>('select id from users where username = ?')
						.get(testUser.username)

					const now = Date.now()
					db.query(
						'insert or ignore into channels (id, title, deleted, createdAt) values (?, ?, ?, ?)',
					).run(channelId, 'Feed history test', 0, now)
					db.query(
						'insert or ignore into videos (id, channelId, title, duration, views, publishedAt, updatedAt) values (?, ?, ?, ?, ?, ?, ?)',
					).run(videoId, channelId, 'Feed history test video', 600, 1_100_000, now - 3_600_000, now)
					db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
						user?.id ?? '',
						channelId,
						now,
					)

					return user?.id ?? ''
				})()

				expect(userId).not.toBe('')

				// History off: the feed still renders, and neither the render nor the click is saved anywhere.
				await setWatchHistory(page, origin, false)
				const before = recorded(databasePath, userId)
				await loadFeed(page, origin)
				await clickFeed(page, origin)

				expect(recorded(databasePath, userId)).toEqual({ ...before, rows: 0, opened: 0 })

				// History on: the same render and click are recorded, for the user and in the daily totals.
				await setWatchHistory(page, origin, true)
				await loadFeed(page, origin)
				await expect.poll(() => recorded(databasePath, userId).rows).toBe(1)
				await clickFeed(page, origin)

				expect(recorded(databasePath, userId)).toEqual({
					rows: 1,
					opened: 1,
					impressions: before.impressions + 1,
					clicks: before.clicks + 1,
				})

				// Clearing history with history on erases the user's feed record; the daily totals stay.
				await clearHistory(page, origin)

				expect(recorded(databasePath, userId)).toEqual({
					rows: 0,
					opened: 0,
					impressions: before.impressions + 1,
					clicks: before.clicks + 1,
				})

				/*
				 * And with history off, what was kept before it was turned off goes too: from the History page,
				 * which offers to clear even with no watched video, since the feed's record is all there is.
				 */
				await loadFeed(page, origin)
				await expect.poll(() => recorded(databasePath, userId).rows).toBe(1)
				await setWatchHistory(page, origin, false)
				await page.goto('/feed/history')
				await page.getByRole('button', { name: 'Clear all history' }).click()
				await page.getByRole('button', { name: 'Clear history', exact: true }).click()
				await expect(page.getByRole('button', { name: 'Clear all history' })).toHaveCount(0)

				expect(recorded(databasePath, userId).rows).toBe(0)
			} finally {
				await context.close()
			}
		})
	})
})
