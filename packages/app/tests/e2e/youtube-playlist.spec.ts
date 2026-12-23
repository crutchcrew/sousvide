import { serve, spawn } from 'bun'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { expect, test } from '@playwright/test'

import { failThenRetry, scrollToCount, stubWatchPage, watchAndReturn } from './setup/long-lists'

const ROWS = '[data-load-more-list] > li'

/** Runs `visit` against an instance of its own, whose YouTube is `setup/youtube-playlist.ts`. */
async function withStubbedYoutube(visit: (origin: string) => Promise<void>): Promise<void> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	const origin = `http://127.0.0.1:${port}`
	const dir = await mkdtemp(join(tmpdir(), 'sousvide-youtube-playlist-'))

	const server = spawn(
		[execPath, '--preload', './tests/e2e/setup/youtube-playlist.ts', './src/start.ts'],
		{
			env: {
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: `${port}`,
				SOUSVIDE_DATABASE_PATH: join(dir, 'test.db'),
				SOUSVIDE_ACCESS: 'public',
			},
		},
	)

	try {
		await expect(async () => {
			const response = await fetch(`${origin}/healthz`)

			expect(response.ok).toBe(true)
		}).toPass({ timeout: 30_000 })
		await visit(origin)
	} finally {
		server.kill('SIGKILL')
		await server.exited
		await rm(dir, { recursive: true, force: true })
	}
}

test.describe('YouTube playlist', () => {
	test('250 videos load on scroll, and the link pages through them without JavaScript', async ({
		page,
		browser,
	}) => {
		await withStubbedYoutube(async (origin) => {
			await stubWatchPage(page, '/search')
			await page.goto(`${origin}/playlist?list=PLlongtube`)
			await expect(page.locator(ROWS)).toHaveCount(100)
			await expect(page.getByRole('link', { name: 'Play', exact: true })).toBeVisible()
			// One video of the second hundred can't be played, so it has no row.
			await failThenRetry(page, ROWS, 199)
			await scrollToCount(page, ROWS, 249)
			await expect(page.locator(ROWS).last()).toContainText('Tube 250')
			await expect(page.getByRole('link', { name: 'Older' })).toHaveCount(0)
			await watchAndReturn(page, ROWS, 'Tube 177')

			const context = await browser.newContext({ javaScriptEnabled: false })
			const plain = await context.newPage()

			await plain.goto(`${origin}/playlist?list=PLlongtube`)
			await plain.getByRole('link', { name: 'Older' }).click()
			await expect(plain).toHaveURL(/\/playlist\?list=PLlongtube&cursor=/u)
			await expect(plain.locator(ROWS)).toHaveCount(99)
			await expect(plain.locator(ROWS).first()).toContainText('Tube 101')
			await expect(plain.getByRole('link', { name: 'Play', exact: true })).toHaveCount(0)

			const malformed = await plain.request.get(`${origin}/playlist?list=PLlongtube&cursor=abc`)

			expect(malformed.status()).toBe(400)
			await context.close()
		})
	})
})
