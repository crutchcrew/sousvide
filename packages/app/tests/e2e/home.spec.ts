import { env } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, test } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

test.describe('home feed', () => {
	test('home feed loads after client-side navigation', async ({ page, baseURL }) => {
		// Fail on any external browser request: the local suite must stay offline.
		await page.route('**/*', async (route) => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(new URL(route.request().url()).origin).toBe(new URL(baseURL!).origin)
			await route.continue()
		})

		const testUser = credentialsFactory.build()
		await register(page, testUser)
		await page.getByRole('button', { name: 'Skip setup' }).click()
		// Skipping sets the marker first and then leaves, so wait for the feed before navigating on.
		await expect(page).toHaveURL(/\/$/u)

		expect(env.E2E_DATABASE_PATH).toBeTruthy()
		using db = new Database(env.E2E_DATABASE_PATH)

		const user = db
			.query<{ id: string }, [string]>('select id from users where username = ?')
			.get(testUser.username)

		const userId = user?.id ?? ''

		expect(userId).not.toBe('')

		const channelId = 'UCHomeFeedNavigationTest'
		const createdAt = Date.now()
		db.query('insert into channels (id, title, deleted, createdAt) values (?, ?, ?, ?)').run(
			channelId,
			'Home feed navigation test',
			0,
			createdAt,
		)
		db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
			userId,
			channelId,
			createdAt,
		)

		await page.goto('/account')
		await page.getByRole('link', { name: 'Home', exact: true }).first().click()
		await expect(page.getByRole('heading', { name: 'Nothing new to recommend' })).toBeVisible()
	})
})
