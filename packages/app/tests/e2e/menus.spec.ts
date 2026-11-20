import { env } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, test, type Page } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

/* Rows the server never has to ask YouTube about: titled videos of a channel refreshed just now. */
const CHANNEL_ID = 'UCMenusFlowsE2eTest00000'

const VIDEOS = [
	{ id: 'menusE2e00A', title: 'Alpha' },
	{ id: 'menusE2e00E', title: 'Bravo' },
]

/** What `openSubscriptions` made for one user: the ids of their two playlists. */
interface Library {
	tripId: string
	takenId: string
}

/**
 * Registers a user subscribed to a channel with two videos, and opens their subscriptions feed.
 * They own two playlists: "Road trip", which holds Alpha, and "Taken", which holds nothing.
 */
async function openSubscriptions(page: Page): Promise<Library> {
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
	).run(CHANNEL_ID, 'Menu flows', now, now)
	db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
		userId,
		CHANNEL_ID,
		now,
	)

	for (const [index, video] of VIDEOS.entries()) {
		db.query(
			`insert or ignore into videos (id, channelId, title, type, duration, publishedAt, updatedAt)
			 values (?, ?, ?, 'video', 600, ?, ?)`,
		).run(video.id, CHANNEL_ID, video.title, now - index * 60_000, now)
		db.query(
			'insert or ignore into video_details (videoId, description, fetchedAt) values (?, ?, ?)',
		).run(video.id, '', now)
	}

	const insertPlaylist = db.query(
		'insert into playlists (id, userId, title, createdAt, updatedAt) values (?, ?, ?, ?, ?)',
	)

	insertPlaylist.run(library.tripId, userId, 'Road trip', now, now)
	insertPlaylist.run(library.takenId, userId, 'Taken', now, now)
	db.query(
		'insert into playlist_videos (playlistId, videoId, rank, addedAt) values (?, ?, ?, ?)',
	).run(library.tripId, 'menusE2e00A', 'a0', now)

	await page.goto('/feed/subscriptions')

	return library
}

/*
 * A card shows its menu button while it has the pointer or the focus. The keyboard opens it here:
 * hovering the card would prefetch its watch page. The menu hydrates when the page is idle, so
 * press until it answers.
 */
async function openCardMenu(page: Page, title: string): Promise<void> {
	const menuButton = page
		.getByRole('article')
		.filter({ hasText: title })
		.getByRole('button', { name: 'More options' })

	await expect(async () => {
		await menuButton.focus()
		await page.keyboard.press('Enter')
		await expect(page.getByRole('menu', { name: 'Video options' })).toBeVisible({ timeout: 1000 })
	}).toPass()
}

test.describe('menus', () => {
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

	test('a click on another card while a card menu is open opens that video', async ({ page }) => {
		await openSubscriptions(page)

		// The watch page of a made-up video would send the server to YouTube.
		await page.route('**/watch?**', async (route) => {
			await route.fulfill({ contentType: 'text/html', body: '<title>Watch</title>' })
		})

		await openCardMenu(page, 'Alpha')
		await page
			.getByRole('article')
			.filter({ hasText: 'Bravo' })
			.getByRole('link', { name: 'Bravo' })
			.click()

		await expect(page).toHaveURL(/\/watch\?v=menusE2e00E/u)
	})

	test('Save to Watch later confirms with a toast, and Undo takes the video out again', async ({
		page,
	}) => {
		await openSubscriptions(page)

		const toaster = page.locator('[data-slot="toaster"]')
		const watchLater = page.locator('#playlist-list > li')

		await openCardMenu(page, 'Bravo')
		await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
		await expect(toaster.getByText('Saved to Watch later')).toBeVisible()

		const undone = page.waitForResponse(
			(response) =>
				response.request().method() === 'DELETE' &&
				response.url().endsWith('/api/playlists/WL/videos/menusE2e00E'),
		)

		await toaster.getByRole('button', { name: 'Undo' }).click()

		const removed = await undone

		expect(removed.status()).toBe(204)
		await expect(toaster.getByText('Saved to Watch later')).toHaveCount(0)

		// A video saved earlier is not saved again, and gets no Undo that would remove that save.
		await openCardMenu(page, 'Bravo')
		await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
		await expect(toaster.getByText('Saved to Watch later')).toBeVisible()
		await openCardMenu(page, 'Bravo')
		await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
		await expect(toaster.getByText('Already in Watch later')).toBeVisible()
		await expect(toaster.getByRole('button', { name: 'Undo' })).toHaveCount(1)

		await page.goto('/playlist?list=WL')
		await expect(watchLater).toHaveCount(1)
	})

	test('the Save video dialog confirms what it saved once it has closed', async ({ page }) => {
		await openSubscriptions(page)
		await openCardMenu(page, 'Bravo')
		await page.getByRole('menuitem', { name: 'Save to playlist' }).click()

		const dialog = page.getByRole('dialog')

		await dialog.getByRole('checkbox', { name: 'Taken' }).check()
		await dialog.getByRole('checkbox', { name: 'Road trip' }).check()
		await dialog.getByRole('button', { name: 'Save', exact: true }).click()
		await expect(dialog).toBeHidden()
		await expect(page.locator('[data-slot="toaster"]')).toHaveText('Saved to 2 playlists')
	})

	// oxlint-disable-next-line eslint/max-statements -- One dialog's whole life, in order.
	test('the Save video dialog saves the marked playlists at once, and a new one', async ({
		page,
	}) => {
		const library = await openSubscriptions(page)

		await openCardMenu(page, 'Alpha')
		await page.getByRole('menuitem', { name: 'Save to playlist' }).click()

		const dialog = page.getByRole('dialog')

		// One request lists the playlists and what they hold; history is not offered.
		await expect(dialog.getByRole('checkbox', { name: 'Taken' })).not.toBeChecked()
		await expect(dialog.getByRole('checkbox', { name: 'Road trip' })).toBeChecked()
		await expect(dialog.getByRole('checkbox', { name: 'History' })).toHaveCount(0)

		// A checkbox only marks: no video is saved or removed until Save.
		const writes: string[] = []

		page.on('request', (request) => {
			if (request.url().includes('/videos/') && request.method() !== 'GET') {
				writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
			}
		})
		await dialog.getByRole('checkbox', { name: 'Taken' }).check()
		await dialog.getByRole('checkbox', { name: 'Road trip' }).uncheck()

		// While a playlist is being created Save waits: it would send the marks without the new one.
		const creation = Promise.withResolvers<null>()

		await page.route('**/api/playlists', async (route) => {
			await creation.promise
			await route.continue()
		})
		await dialog.getByRole('button', { name: 'New playlist' }).click()
		await dialog.getByLabel('Playlist name').fill('Fresh')
		await dialog.getByRole('button', { name: 'Create', exact: true }).click()
		await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
		creation.resolve(null)
		await expect(dialog.getByRole('checkbox', { name: 'Fresh' })).toBeChecked()

		// A title that is taken says so instead of failing silently.
		await dialog.getByRole('button', { name: 'New playlist' }).click()
		await dialog.getByLabel('Playlist name').fill('Fresh')
		await dialog.getByRole('button', { name: 'Create', exact: true }).click()
		await expect(page.getByText('A playlist with this title already exists.')).toBeVisible()
		expect(writes).toEqual([])

		// A save that fails for one playlist keeps the dialog open, with the choices and the error.
		const takenVideos = `**/api/playlists/${library.takenId}/videos/*`

		await page.route(takenVideos, async (route) => {
			await route.abort()
		})
		await dialog.getByRole('button', { name: 'Save', exact: true }).click()
		await expect(dialog.getByRole('alert')).toHaveText("Couldn't save to “Taken”. Try again.")
		await expect(dialog.getByRole('checkbox', { name: 'Taken' })).toBeChecked()
		await expect(dialog.getByRole('checkbox', { name: 'Road trip' })).not.toBeChecked()

		// Saving again sends only what failed, then closes the dialog.
		await page.unroute(takenVideos)
		writes.length = 0
		await dialog.getByRole('button', { name: 'Save', exact: true }).click()
		await expect(dialog).toBeHidden()
		expect(writes).toEqual([`PUT /api/playlists/${library.takenId}/videos/menusE2e00A`])

		await page.goto(`/playlist?list=${library.takenId}`)
		await expect(page.locator('#playlist-list > li')).toHaveCount(1)
		await page.goto(`/playlist?list=${library.tripId}`)
		await expect(page.locator('#playlist-list > li')).toHaveCount(0)
	})
})
