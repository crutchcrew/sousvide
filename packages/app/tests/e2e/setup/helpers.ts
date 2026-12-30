import { env } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, type Locator, type Page } from '@playwright/test'

import type { Credentials } from '#tests/factories/credentials'

import { credentialsFactory } from './factories'

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export async function register(
	page: Page,
	testUser = credentialsFactory.build({ displayName: 'Test user' }),
) {
	await page.goto('/signup')
	/* The reveal buttons are labelled "Show password" and "Show repeat password", so match the labels exactly. */
	await page.getByLabel('Username').fill(testUser.username)
	await page.getByLabel('Password', { exact: true }).fill(testUser.password)
	await page.getByLabel('Repeat password', { exact: true }).fill(testUser.password)
	await page.getByRole('button', { name: 'Create account', exact: true }).click()
	// A new account lands on the onboarding page (ACUX-5).
	await expect(page).toHaveURL(/\/welcome\/name$/u)
	await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible()
}

export async function signUp(
	page: Page,
	testUser = credentialsFactory.build(),
): Promise<Credentials> {
	await register(page, testUser)
	await page.getByRole('button', { name: 'Skip setup' }).click()
	await expect(page).toHaveURL(/\/$/u)

	return testUser
}

/* Separate addresses keep parallel registrations and sign-ins below the per-address rate limits. */
export async function ownAddress(page: Page): Promise<void> {
	const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))

	await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
}

/** Opens the account menu. It is an island: until it hydrates, a click on its button does nothing. */
export async function openAccountMenu(page: Page): Promise<void> {
	const button = page.getByRole('button', { name: 'Account menu' })

	await expect(page.locator('astro-island', { has: button })).not.toHaveAttribute('ssr')
	await button.click()
}

/** Opens the sidebar. Right after a redirect its script may not have run yet, and a press on Menu is lost: press again. */
export async function openSidebar(page: Page): Promise<void> {
	const menu = page.getByRole('button', { name: 'Menu', exact: true })

	await expect(async () => {
		if ((await menu.getAttribute('aria-expanded')) !== 'true') {
			await menu.click()
		}

		await expect(menu).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 })
	}).toPass({ timeout: 15_000 })
}

/**
 * Puts a row of a long list in the middle of the screen and waits for it to stay there. Rows that
 * loaded on scroll have an estimated height until they are near the screen, so after a jump the
 * ones above take their real height and move the row a few pixels. A click during that move makes
 * Playwright scroll the row somewhere else first.
 */
export async function centreRow(row: Locator): Promise<void> {
	await row.evaluate(async (element) => {
		element.scrollIntoView({ block: 'center' })

		const contentAbove = element.previousElementSibling?.firstElementChild

		let settledFrames = 0

		// Once the row above has rendered, the scroll position makes up for the new heights by the next frame.
		while (settledFrames < 3) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- frames come one after another
			await new Promise((resolve) => {
				requestAnimationFrame(resolve)
			})
			settledFrames =
				contentAbove?.checkVisibility({ contentVisibilityAuto: true }) === false
					? 0
					: settledFrames + 1
		}
	})
}

// Fixed prerecorded video id (no live discovery).
export const videoId = 'DLOQOUWmRpI'

/**
 * Signs in as the admin that global setup registered: on the main instance, or with `docs` on the private
 * docs instance (the page's base URL must be that instance's).
 */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export async function signInAsAdmin(page: Page, instance: 'main' | 'docs' = 'main') {
	const [username, password] =
		instance === 'docs'
			? [env.E2E_DOCS_ADMIN_USERNAME, env.E2E_DOCS_ADMIN_PASSWORD]
			: [env.E2E_ADMIN_USERNAME, env.E2E_ADMIN_PASSWORD]

	await ownAddress(page)
	await page.goto('/signin')
	await page.getByLabel('Username').fill(username ?? '')
	await page
		.getByLabel('Password')
		.and(page.locator('input'))
		.fill(password ?? '')
	await page.getByRole('button', { name: 'Sign in', exact: true }).click()
	await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible()
}

/** The status of a GET with the page's cookies, for endpoints that aren't pages. */
export async function statusOf(page: Page, path: string): Promise<number> {
	const response = await page.request.get(path)

	return response.status()
}

/** Headers that vary per response and say nothing about how the instance answers. */
const VOLATILE_HEADERS = new Set(['date', 'content-length', 'etag', 'set-cookie'])

/*
 * The headers of a GET with the page's cookies, without the ones that differ on every response. The script
 * hashes in the CSP differ too: Astro hashes inline island scripts that carry a random id per request.
 */
export async function headersOf(page: Page, path: string): Promise<Record<string, string>> {
	const response = await page.request.get(path)

	return Object.fromEntries(
		Object.entries(response.headers())
			.filter(([name]) => !VOLATILE_HEADERS.has(name))
			.map(([name, value]) => [name, value.replaceAll(/'sha256-[^']*'/gu, "'sha256-…'")]),
	)
}

/** The `Cache-Control` of a GET with the page's cookies. */
export async function cacheControlOf(page: Page, path: string): Promise<string | undefined> {
	const headers = await headersOf(page, path)

	return headers['cache-control']
}

/** Opens the shared e2e SQLite database with a busy timeout so parallel workers never trip `SQLITE_BUSY`. */
export function openE2eDb(): Database {
	expect(env.E2E_DATABASE_PATH).toBeTruthy()
	const db = new Database(env.E2E_DATABASE_PATH)
	db.run('PRAGMA busy_timeout = 5000;')

	return db
}

export function userIdOf(username: string): string {
	using db = openE2eDb()

	return (
		db.query<{ id: string }, [string]>('select id from users where username = ?').get(username)
			?.id ?? ''
	)
}

/** Gives a registered user one subscription, so the home page builds a feed instead of the start-up prompt. */
export function subscribeTo(username: string, channelId: string): void {
	using db = openE2eDb()

	const userId = userIdOf(username)

	expect(userId).not.toBe('')

	const now = Date.now()
	db.query('insert into channels (id, title, deleted, createdAt) values (?, ?, ?, ?)').run(
		channelId,
		'Feed failure test',
		0,
		now,
	)
	db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
		userId,
		channelId,
		now,
	)
}
