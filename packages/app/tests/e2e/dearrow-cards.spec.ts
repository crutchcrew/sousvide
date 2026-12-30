import { serve, spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { expect, test, type Page } from '@playwright/test'
import { type } from 'arktype'

import { cardVideos } from './setup/dearrow-card-videos'
import { register } from './setup/helpers'

const { subscribed, found } = cardVideos

const searchAnswer = type({
	items: type({ item: { title: 'string', 'originalTitle?': 'string' } }).array(),
})

/** Runs `visit` against an instance of its own, whose YouTube and DeArrow are `setup/dearrow-cards.ts`. */
async function withStubbedDeArrow(
	visit: (origin: string, database: string) => Promise<void>,
): Promise<void> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	const origin = `http://127.0.0.1:${port}`
	const dir = await mkdtemp(join(tmpdir(), 'sousvide-dearrow-cards-'))
	const database = join(dir, 'test.db')

	const server = spawn(
		[execPath, '--preload', './tests/e2e/setup/dearrow-cards.ts', './src/start.ts'],
		{
			env: {
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: `${port}`,
				SOUSVIDE_DATABASE_PATH: database,
				SOUSVIDE_ACCESS: 'public',
				SOUSVIDE_REGISTRATION: 'open',
			},
		},
	)

	try {
		await expect(async () => {
			const response = await fetch(`${origin}/healthz`)

			expect(response.ok).toBe(true)
		}).toPass({ timeout: 30_000 })
		await visit(origin, database)
	} finally {
		server.kill('SIGKILL')
		await server.exited
		await rm(dir, { recursive: true, force: true })
	}
}

/** Subscribes the only user to a channel with one fresh video. */
function seedSubscription(database: string): void {
	using db = new Database(database)
	const now = Date.now()
	const channelId = 'UCDeArrowCardsTest'.padEnd(24, 'x')

	db.run('PRAGMA busy_timeout = 5000;')
	db.query('insert into channels (id, title, deleted, createdAt) values (?, ?, 0, ?)').run(
		channelId,
		'DeArrow test',
		now,
	)
	db.query(
		'insert into videos (id, channelId, title, duration, views, publishedAt, updatedAt) values (?, ?, ?, 600, 1000, ?, ?)',
	).run(subscribed.id, channelId, subscribed.original, now - 3_600_000, now)
	db.query(
		'insert into subscriptions (userId, channelId, createdAt) select id, ?, ? from users',
	).run(channelId, now)
}

test.describe('DeArrow titles on cards', () => {
	test('home and search show the voted title with the original in the tooltip, until titles are off', async ({
		browser,
	}) => {
		await withStubbedDeArrow(async (origin, database) => {
			const context = await browser.newContext({ baseURL: origin })
			const page: Page = await context.newPage()

			async function expectCards(titles: 'voted' | 'original') {
				await page.goto('/')

				const home = page.locator('[data-feed-grid] h3 a')

				await expect(home).toHaveText(subscribed[titles])
				await page.goto('/search?q=showers')

				const result = page.locator(`h3 a[href*="${found.id}"]`)

				await expect(result).toHaveText(found[titles])
				await expect(result).toHaveAttribute('title', found.original)

				const response = await page.request.get('/api/search?q=showers')

				expect(response.ok()).toBe(true)

				const { items } = searchAnswer.assert(await response.json())

				expect(items.map(({ item }) => [item.title, item.originalTitle])).toEqual([
					[found[titles], titles === 'voted' ? found.original : undefined],
				])
			}

			await register(page)
			await page.getByRole('button', { name: 'Skip setup' }).click()
			await expect(page).toHaveURL(/\/$/u)
			seedSubscription(database)

			await expectCards('voted')
			await page.goto('/')
			await expect(page.getByRole('link', { name: subscribed.voted })).toHaveAttribute(
				'title',
				subscribed.original,
			)

			// By links, not `goto`: a full load drops the lists kept for going back.
			await page.getByRole('button', { name: 'Account menu' }).click()
			await page.getByRole('menuitem', { name: 'Settings' }).click()
			await page
				.getByRole('navigation', { name: 'Settings' })
				.getByRole('link', { name: 'Player' })
				.click()
			await page.getByRole('checkbox', { name: 'Use DeArrow titles' }).uncheck()
			await page.getByRole('button', { name: 'Save player settings' }).click()
			await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
			await page.goBack()
			await expect(page).toHaveURL(/\/account$/u)
			await page.goBack()
			await expect(page).toHaveURL(/\/$/u)
			await expect(page.locator('[data-feed-grid] h3 a')).toHaveText(subscribed.original)
			await expectCards('original')
			await context.close()
		})
	})
})
