import { env } from 'bun'
import { Database } from 'bun:sqlite'

import { expect, type CDPSession, type Locator, type Page } from '@playwright/test'
import { generateNKeysBetween } from 'fractional-indexing'

import { credentialsFactory } from './factories'
import { register } from './helpers'

const CHANNEL_ID = 'UCPlaylistReorderE2eTst'

/** More than one page of the playlist, which has 50 rows. */
export const COUNT = 60

export function videoIdAt(index: number): string {
	// The last character of an id is one of sixteen.
	return `order${`${index}`.padStart(5, '0')}A`
}

export const ORDER = Array.from({ length: COUNT }, (_, index) => videoIdAt(index))

/** The order after the video at `from` moved to `to`. */
export function moved(from: number, to: number): string[] {
	return ORDER.toSpliced(from, 1).toSpliced(to, 0, videoIdAt(from))
}

/** Registers a user with `COUNT` videos in a playlist, and opens it. */
export async function openPlaylist(page: Page): Promise<string> {
	const testUser = credentialsFactory.build()

	await register(page, testUser)

	using db = new Database(env.E2E_DATABASE_PATH)
	const now = Date.now()

	const user = db
		.query<{ id: string }, [string]>('select id from users where username = ?')
		.get(testUser.username)

	const playlistId = `r${user?.id.slice(1) ?? ''}`

	db.transaction(() => {
		db.query(
			'insert or ignore into channels (id, title, deleted, createdAt, refreshedAt) values (?, ?, 0, ?, ?)',
		).run(CHANNEL_ID, 'Playlist reorder', now, now)
		db.query(
			"insert into playlists (id, userId, title, createdAt, updatedAt) values (?, ?, 'Order', ?, ?)",
		).run(playlistId, user?.id ?? '', now, now)

		for (const [index, rank] of generateNKeysBetween(null, null, COUNT).entries()) {
			const id = videoIdAt(index)

			db.query(
				`insert or ignore into videos (id, channelId, title, type, duration, publishedAt, updatedAt)
				 values (?, ?, ?, 'video', 600, ?, ?)`,
			).run(id, CHANNEL_ID, `Order ${index}`, now, now)
			// Fresh details, so nothing sends the server to YouTube.
			db.query(
				'insert or ignore into video_details (videoId, description, fetchedAt) values (?, ?, ?)',
			).run(id, '', now)
			db.query(
				'insert into playlist_videos (playlistId, videoId, rank, addedAt) values (?, ?, ?, ?)',
			).run(playlistId, id, rank, now)
		}
	})()

	await page.goto(`/playlist?list=${playlistId}`)

	return playlistId
}

/** The order the server saved. */
export function savedOrder(playlistId: string): string[] {
	using db = new Database(env.E2E_DATABASE_PATH)

	return db
		.query<{ videoId: string }, [string]>(
			'select videoId from playlist_videos where playlistId = ? order by rank',
		)
		.all(playlistId)
		.map(({ videoId }) => videoId)
}

export function rowAt(page: Page, index: number): Locator {
	return page.locator(`#playlist-list > li[data-video-id="${videoIdAt(index)}"]`)
}

export function gripAt(page: Page, index: number): Locator {
	return page.getByRole('button', { name: `Reorder Order ${index}`, exact: true })
}

export async function centreOf(target: Locator): Promise<{ x: number; y: number }> {
	const box = await target.boundingBox()

	return {
		x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
		y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
	}
}

export async function topOf(target: Locator): Promise<number> {
	const box = await target.boundingBox()

	return box?.y ?? Number.NaN
}

/** Presses the grip of a row and moves it a little, so it is lifted. */
export async function lift(page: Page, index: number): Promise<{ x: number; y: number }> {
	const start = await centreOf(gripAt(page, index))

	await page.mouse.move(start.x, start.y)
	await page.mouse.down()
	await page.mouse.move(start.x, start.y + 20, { steps: 4 })
	await expect(rowAt(page, index)).toHaveAttribute('data-dragging')

	return start
}

export async function expectNoSlides(page: Page): Promise<void> {
	await expect
		.poll(async () =>
			page
				.locator('#playlist-list')
				.evaluate((list) => [...list.children].flatMap((row) => row.getAnimations()).length),
		)
		.toBe(0)
}

/** The row that is held away from the edges has stopped scrolling the page. */
export async function expectScrollStopped(page: Page): Promise<void> {
	await expect
		.poll(async () =>
			page.evaluate(async () => {
				const before = window.scrollY

				await new Promise((resolve) => {
					setTimeout(resolve, 200)
				})

				return window.scrollY - before
			}),
		)
		.toBe(0)
}

/** Everything a drag puts on the rows is gone, and so are the slides. */
export async function expectAtRest(page: Page): Promise<void> {
	await expect(
		page.locator('#playlist-list > :is([data-dragging], [style*="translate"])'),
	).toHaveCount(0)
	await expectNoSlides(page)
}

export function countMoves(page: Page): () => number {
	let count = 0

	page.on('request', (request) => {
		count += request.method() === 'PATCH' ? 1 : 0
	})

	return () => count
}

type Touch = 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel'

/** One event of a finger; it has no place when it leaves. */
export async function touch(
	client: CDPSession,
	type: Touch,
	at?: { x: number; y: number },
): Promise<void> {
	await client.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
}

/** Moves a finger that is down by `distance` pixels in small steps. */
export async function slideFinger(
	client: CDPSession,
	from: { x: number; y: number },
	distance: number,
): Promise<void> {
	for (let step = 1; step <= 10; step += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- the finger moves one step after another
		await touch(client, 'touchMove', { x: from.x, y: from.y + (distance * step) / 10 })
	}
}
