import { env } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, test, type Page } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

/* Rows the server never has to ask YouTube about: titled videos of channels refreshed just now. */
const CHANNELS = [
	{ id: 'UCGroupsFlowsE2eTest0001', name: 'Kitchen', videoId: 'groupsE2e0A', video: 'Soup' },
	{ id: 'UCGroupsFlowsE2eTest0002', name: 'Garage', videoId: 'groupsE2e0E', video: 'Engine' },
]

function subscribe(username: string): void {
	using db = new Database(env.E2E_DATABASE_PATH)
	const now = Date.now()

	for (const { id, name, videoId, video } of CHANNELS) {
		db.query(
			'insert or ignore into channels (id, title, deleted, createdAt, refreshedAt) values (?, ?, 0, ?, ?)',
		).run(id, name, now, now)
		db.query(
			`insert into subscriptions (userId, channelId, createdAt)
			 select id, ?, ? from users where username = ?`,
		).run(id, now, username)
		db.query(
			`insert or ignore into videos (id, channelId, title, type, duration, publishedAt, updatedAt)
			 values (?, ?, ?, 'video', 600, ?, ?)`,
		).run(videoId, id, video, now, now)
	}
}

/** Opens a group dialog. Its buttons are an island: press until it answers. */
async function openDialog(page: Page, button: 'New group' | 'Edit group'): Promise<void> {
	await expect(async () => {
		await page.getByRole('button', { name: button }).click()
		await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1000 })
	}).toPass()
}

/** Creates a group of the named channel through the dialog, which opens its page. */
async function createGroup(page: Page, name: string, channel: string): Promise<void> {
	const dialog = page.getByRole('dialog')

	await openDialog(page, 'New group')
	await dialog.getByLabel('Group name').fill(name)
	await dialog.getByText(channel).click()
	await dialog.getByRole('button', { name: 'Save' }).click()
	await expect(page).toHaveURL(/\/feed\/subscriptions\?group=[a-z0-9]{16}$/u)
}

test.describe('subscription groups', () => {
	const testUser = credentialsFactory.build()

	test.beforeEach(async ({ page, baseURL }) => {
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))

		// Registration is limited to three per address, so each test registers from its own one.
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
		// Fail on any external browser request: the local suite must stay offline.
		await page.route('**/*', async (route) => {
			expect(new URL(route.request().url()).origin).toBe(baseURL)
			await route.continue()
		})
	})

	test('filter the feed on both tabs, and on another device', async ({
		page,
		browser,
		baseURL,
	}) => {
		await register(page, testUser)
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		subscribe(testUser.username)
		await page.goto('/feed/subscriptions')
		await expect(page.getByRole('article')).toHaveCount(2)

		await createGroup(page, 'Food', 'Kitchen')
		await expect(page.getByRole('article')).toHaveCount(1)
		await expect(page.getByRole('article')).toContainText('Soup')

		const groupUrl = page.url()

		await page.getByRole('link', { name: 'Ungrouped' }).click()
		await expect(page).toHaveURL(/\?group=ungrouped$/u)
		await expect(page.getByRole('article')).toHaveCount(1)
		await expect(page.getByRole('article')).toContainText('Engine')
		await page.getByRole('tab', { name: 'Hidden' }).click()
		await expect(page).toHaveURL(/\/hidden\?group=ungrouped$/u)

		const other = await browser.newContext({ baseURL })
		const otherPage = await other.newPage()

		await otherPage.goto('/signin')
		await otherPage.getByLabel('Username').fill(testUser.username)
		await otherPage.getByLabel('Password', { exact: true }).fill(testUser.password)
		await otherPage.getByRole('button', { name: 'Sign in', exact: true }).click()
		await expect(otherPage.getByRole('button', { name: 'Account menu' })).toBeVisible()
		await otherPage.goto(groupUrl)
		await expect(otherPage.getByRole('article')).toHaveCount(1)
		await expect(otherPage.getByRole('article')).toContainText('Soup')
		await other.close()
	})

	test('renaming and deleting a group keep the subscriptions', async ({ page }) => {
		const editor = credentialsFactory.build()
		const dialog = page.getByRole('dialog')
		const groups = page.getByRole('navigation', { name: 'Subscription groups' })

		await register(page, editor)
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)
		subscribe(editor.username)
		await page.goto('/feed/subscriptions')
		await createGroup(page, 'Food', 'Kitchen')

		const groupUrl = page.url()

		await openDialog(page, 'Edit group')
		await expect(dialog.getByRole('checkbox', { name: 'Kitchen' })).toBeChecked()
		await dialog.getByLabel('Group name').fill('Everything')
		await dialog.getByText('Garage').click()
		await dialog.getByRole('button', { name: 'Save' }).click()
		await expect(groups.getByRole('link', { name: 'Everything' })).toHaveAttribute(
			'aria-current',
			'page',
		)
		await expect(page.getByRole('article')).toHaveCount(2)

		await openDialog(page, 'Edit group')
		await dialog.getByRole('button', { name: 'Delete group' }).click()
		await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
		await expect(page).toHaveURL(/\/feed\/subscriptions$/u)
		await expect(groups).toBeHidden()
		await expect(page.getByRole('article')).toHaveCount(2)

		const missing = await page.request.get(groupUrl)

		expect(missing.status()).toBe(404)
	})
})
