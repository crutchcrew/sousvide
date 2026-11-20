import { env } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, test, type Page } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

/* Rows the server never has to ask YouTube about: titled videos of a channel refreshed just now. */
const CHANNEL_ID = 'UCLibraryFlowsE2eTest000'

const VIDEOS = [
	{ id: 'libraryE2eA', title: 'Alpha' },
	{ id: 'libraryE2eE', title: 'Bravo' },
	{ id: 'libraryE2eI', title: 'Charlie' },
]

/** What `seedLibrary` made for one user: the ids of their two playlists. */
interface Library {
	tripId: string
	takenId: string
}

interface Seed {
	/** Also put the three videos in the watch history. */
	history?: boolean
	/** Also subscribe to the videos' channel, so the subscriptions page lists them as cards. */
	subscribed?: boolean
}

/**
 * Registers a user and seeds their library: two playlists of their own, "Road trip" with three
 * videos and "Taken" with none. The database is shared between the tests, so the channel and the
 * videos are made once and the playlist ids hold the user id.
 *
 * Nothing here sends the server to YouTube: every video has fresh details. History and the
 * subscription are seeded only where a test needs them, because the home feed looks up videos
 * related to what was watched and to what the user subscribes to.
 */
async function signUpWithLibrary(page: Page, seed: Seed = {}): Promise<Library> {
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
	const library = { tripId: `t${userId.slice(1)}`, takenId: `k${userId.slice(1)}` }

	db.query(
		'insert or ignore into channels (id, title, deleted, createdAt, refreshedAt) values (?, ?, 0, ?, ?)',
	).run(CHANNEL_ID, 'Library flows', now, now)

	if (seed.subscribed === true) {
		db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
			userId,
			CHANNEL_ID,
			now,
		)
	}

	const insertPlaylist = db.query(
		'insert into playlists (id, userId, title, createdAt, updatedAt) values (?, ?, ?, ?, ?)',
	)

	insertPlaylist.run(library.tripId, userId, 'Road trip', now, now)
	insertPlaylist.run(library.takenId, userId, 'Taken', now, now)

	for (const [index, video] of VIDEOS.entries()) {
		db.query(
			`insert or ignore into videos (id, channelId, title, type, duration, publishedAt, updatedAt)
			 values (?, ?, ?, 'video', 600, ?, ?)`,
		).run(video.id, CHANNEL_ID, video.title, now - index * 60_000, now)

		db.query(
			'insert or ignore into video_details (videoId, description, fetchedAt) values (?, ?, ?)',
		).run(video.id, '', now)

		for (const playlistId of seed.history === true
			? [library.tripId, `HL${userId}`]
			: [library.tripId]) {
			db.query(
				'insert into playlist_videos (playlistId, videoId, rank, addedAt) values (?, ?, ?, ?)',
			).run(playlistId, video.id, `a${index}`, now - index * 60_000)
		}
	}

	return library
}

/** The titles of the playlist page's rows, top to bottom. */
async function rowTitles(page: Page): Promise<string[]> {
	const rows = page.locator('#playlist-list > li')

	const titles = await rows.evaluateAll((items) =>
		items.map((item) => /Alpha|Bravo|Charlie/u.exec(item.textContent)?.[0] ?? item.textContent),
	)

	return titles
}

test.describe('library', () => {
	test.beforeEach(async ({ page, baseURL }) => {
		// Registration is limited to three per address, so each test registers from its own one.
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })

		// Fail on any external browser request: the local suite must stay offline.
		await page.route('**/*', async (route) => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(new URL(route.request().url()).origin).toBe(new URL(baseURL!).origin)
			await route.continue()
		})
	})

	// oxlint-disable-next-line eslint/max-statements -- One playlist's whole life, in order.
	test('reorder, remove, edit and delete a playlist', async ({ page }) => {
		const library = await signUpWithLibrary(page)

		await page.goto(`/playlist?list=${library.tripId}`)
		await expect(page.getByRole('heading', { name: 'Road trip', level: 1 })).toBeVisible()
		expect(await rowTitles(page)).toEqual(['Alpha', 'Bravo', 'Charlie'])

		// Reorder with the keyboard: one PATCH names the row above, and the order survives a reload.
		const moving = page.waitForResponse(
			(response) =>
				response.request().method() === 'PATCH' &&
				response.url().endsWith(`/api/playlists/${library.tripId}/videos/libraryE2eI`),
		)

		await page.getByRole('button', { name: 'Reorder Charlie' }).focus()
		await page.keyboard.press('ArrowUp')

		const moved = await moving

		expect(moved.status()).toBe(200)
		await page.reload()
		expect(await rowTitles(page)).toEqual(['Alpha', 'Charlie', 'Bravo'])

		// Remove a row.
		const removing = page.waitForResponse(
			(response) => response.request().method() === 'DELETE' && response.url().includes('/videos/'),
		)

		await page
			.locator('#playlist-list > li')
			.first()
			.getByRole('button', { name: 'Remove' })
			.click()

		const removed = await removing

		expect(removed.status()).toBe(204)
		await page.reload()
		expect(await rowTitles(page)).toEqual(['Charlie', 'Bravo'])

		// Edit: a title the user already has renders the form again with the error and what was typed.
		await page.getByRole('link', { name: 'Edit', exact: true }).click()
		await page.getByLabel('Title').fill('Taken')
		await page.getByRole('button', { name: 'Save', exact: true }).click()
		await expect(page.getByRole('alert')).toHaveText('A playlist with this title already exists.')
		await expect(page.getByLabel('Title')).toHaveValue('Taken')

		// A free title saves and returns to the playlist.
		await page.getByLabel('Title').fill('Coast road')
		await page.getByRole('button', { name: 'Save', exact: true }).click()
		await expect(page).toHaveURL(new RegExp(`/playlist\\?list=${library.tripId}$`, 'u'))
		await expect(page.getByRole('heading', { name: 'Coast road', level: 1 })).toBeVisible()

		// Delete, after the confirm dialog.
		await page.getByRole('button', { name: 'Delete playlist' }).click()
		await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
		await expect(page).toHaveURL(/\/$/u)

		const gone = await page.request.get(`/playlist?list=${library.tripId}`)

		expect(gone.status()).toBe(404)
	})

	test('remove a watch from history, then clear it', async ({ page }) => {
		await signUpWithLibrary(page, { history: true })

		await page.goto('/feed/history')
		await expect(page.locator('#history-list li[data-video-id]')).toHaveCount(3)

		const removing = page.waitForResponse(
			(response) => response.request().method() === 'DELETE' && response.url().includes('/videos/'),
		)

		await page
			.locator('#history-list li[data-video-id]')
			.first()
			.getByRole('button', { name: 'Remove' })
			.click()

		const removed = await removing

		expect(removed.status()).toBe(204)
		await expect(page.locator('#history-list li[data-video-id]')).toHaveCount(2)

		await page.getByRole('button', { name: 'Clear all history' }).click()
		await page.getByRole('dialog').getByRole('button', { name: 'Clear history' }).click()
		await expect(page).toHaveURL(/\/feed\/history$/u)
		await expect(page.locator('#history-list')).toHaveCount(0)
	})

	test('delete a playlist from its card menu and stay on the playlists page', async ({ page }) => {
		await signUpWithLibrary(page)

		await page.goto('/feed/playlists')
		await expect(page.getByRole('link', { name: 'Taken' }).first()).toBeVisible()

		// The card menu is a form post to the playlist's page, which returns here.
		const menuButton = page
			.locator('li')
			.filter({ hasText: 'Taken' })
			.getByRole('button', { name: 'More options' })

		await expect(async () => {
			await menuButton.focus()
			await page.keyboard.press('Enter')
			await expect(page.getByRole('menuitem', { name: 'Delete playlist' })).toBeVisible({
				timeout: 1000,
			})
		}).toPass()
		await page.getByRole('menuitem', { name: 'Delete playlist' }).click()
		await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()

		await expect(page).toHaveURL(/\/feed\/playlists$/u)
		await expect(page.getByRole('link', { name: 'Taken' })).toHaveCount(0)
		await expect(page.getByRole('link', { name: 'Road trip' }).first()).toBeVisible()
	})
})
