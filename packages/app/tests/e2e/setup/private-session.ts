import { env, serve, spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { expect, type Page } from '@playwright/test'

import { credentialsFactory } from './factories'
import { register } from './helpers'

/** The one the account subscribes to. */
const FEED_CHANNEL = 'UCPrivateSessionFeed0000'

const OTHER_CHANNEL = 'UCPrivateSessionOther000'

/** The only video on the home feed. */
export const FEED_VIDEO = 'privFeedVdA'

/** Already in the history, 30 seconds in. */
export const SEEN_VIDEO = 'privSeenVdA'

export const OTHER_VIDEO = 'privOthrVdA'

/** Tables of what the server derives from the rest, or keeps to run the sign-in. */
const NOT_RECORDS = new Set(['feed_recommendation_pools', 'feed_recommendations', 'sessions'])

interface AccountRecords {
	/** The rows of every table with a `userId`, by table. */
	tables: Record<string, unknown[]>
	preferences: unknown[]
	impressions: number
	/** What its playlists hold, the history among them. */
	entries: unknown[]
	totals: unknown[]
}

/** Every row the account has, in any table, and the instance's daily feed totals. */
export function records(database: string, userId: string): AccountRecords {
	using db = new Database(database)

	const tables = db
		.query<{ name: string }, []>(
			`select m.name from sqlite_master m join pragma_table_info(m.name) c
			 where m.type = 'table' and c.name = 'userId' order by m.name`,
		)
		.all()
		.filter(({ name }) => !NOT_RECORDS.has(name))

	return {
		tables: Object.fromEntries(
			tables.map(({ name }) => [
				name,
				db.query(`select * from "${name}" where userId = ?`).all(userId),
			]),
		),
		preferences: db.query('select preferences from users where id = ?').all(userId),
		impressions:
			db
				.query<{ count: number }, [string]>(
					'select count(*) as count from feed_events where userId = ?',
				)
				.get(userId)?.count ?? 0,
		entries: db
			.query(
				`select pv.* from playlist_videos pv join playlists p on p.id = pv.playlistId
				 where p.userId = ? order by pv.playlistId, pv.videoId`,
			)
			.all(userId),
		totals: db.query('select * from feed_metrics_daily').all(),
	}
}

export function progressOf(
	database: string,
	userId: string,
	videoId: string,
): number | null | undefined {
	using db = new Database(database)

	return db
		.query<{ progress: number | null }, [string, string]>(
			'select progress from playlist_videos where playlistId = ? and videoId = ?',
		)
		.get(`HL${userId}`, videoId)?.progress
}

/** Registers a user with a subscription, a video on the home feed and one in the history; returns the id. */
export async function signUp(page: Page, database: string): Promise<string> {
	const testUser = credentialsFactory.build()

	await register(page, testUser)

	using db = new Database(database)

	const userId =
		db
			.query<{ id: string }, [string]>('select id from users where username = ?')
			.get(testUser.username)?.id ?? ''

	const now = Date.now()

	db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
		userId,
		FEED_CHANNEL,
		now,
	)
	db.query(
		`insert into playlist_videos (playlistId, videoId, rank, addedAt, progress, progressAt)
		 values (?, ?, 'a0', ?, 30, ?)`,
	).run(`HL${userId}`, SEEN_VIDEO, now, now)
	await page.getByRole('button', { name: 'Skip setup' }).click()
	await expect(page).toHaveURL(/\/$/u)

	return userId
}

/** The videos and their channels, with fresh details. */
function seedVideos(database: string): void {
	using db = new Database(database)
	const now = Date.now()

	for (const [id, channelId] of [
		[FEED_VIDEO, FEED_CHANNEL],
		[SEEN_VIDEO, OTHER_CHANNEL],
		[OTHER_VIDEO, OTHER_CHANNEL],
	] as const) {
		db.query(
			'insert or ignore into channels (id, title, deleted, createdAt, refreshedAt) values (?, ?, 0, ?, ?)',
		).run(channelId, 'Offline channel', now, now)
		db.query(
			`insert into videos (id, channelId, title, type, duration, views, publishedAt, updatedAt)
			 values (?, ?, ?, 'video', 600, 1000, ?, ?)`,
		).run(id, channelId, `Offline ${id}`, now - 3_600_000, now)
		db.query('insert into video_details (videoId, description, fetchedAt) values (?, ?, ?)').run(
			id,
			'',
			now,
		)
	}
}

/** Starts the built app with a database of its own and no way out to YouTube, which `youtube` stands in for. */
export async function startOfflineInstance(
	youtube = './tests/e2e/setup/offline-youtube.ts',
): Promise<{
	baseURL: string
	database: string
	stop: () => Promise<void>
}> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	const dir = await mkdtemp(join(tmpdir(), 'sousvide-private-session-'))
	const database = join(dir, 'test.db')
	const baseURL = `http://127.0.0.1:${port}`

	const server = spawn([execPath, '--preload', youtube, './src/start.ts'], {
		env: {
			SOUSVIDE_HOST: '127.0.0.1',
			SOUSVIDE_PORT: `${port}`,
			SOUSVIDE_DATABASE_PATH: database,
			SOUSVIDE_ACCESS: 'public',
			SOUSVIDE_REGISTRATION: 'open',
			SOUSVIDE_ENABLE_AISLIST: 'off',
			SOUSVIDE_DEARROW_URL: `http://127.0.0.1:${env.E2E_DEARROW_PORT}`,
			SOUSVIDE_TRUST_PROXY: '127.0.0.1',
			// With a proxy set, captions are asked for with the `fetch` that `youtube` replaces. Nothing listens there.
			SOUSVIDE_YOUTUBE_PROXY: 'http://127.0.0.1:1',
			E2E_LOCALES: 'en-XB',
		},
		stdout: 'ignore',
		// Every lookup it is refused is logged as an error.
		stderr: 'ignore',
	})

	async function stop() {
		server.kill('SIGKILL')
		await server.exited
		await rm(dir, { recursive: true, force: true })
	}

	try {
		await expect(async () => {
			const response = await fetch(`${baseURL}/signin`)

			expect(response.status).toBe(200)
		}).toPass({ timeout: 30_000 })
		seedVideos(database)
	} catch (error) {
		await stop()

		throw error
	}

	return { baseURL, database, stop }
}
