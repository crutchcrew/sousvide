import { serve, spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { expect, type Page } from '@playwright/test'

import { credentialsFactory } from './factories'
import { FORMATTING_CHANNEL, FORMATTING_VIDEOS } from './formatting-ids'
import { register } from './helpers'

const HOUR = 3_600_000

const [COMMENTED] = FORMATTING_VIDEOS

/** The channel, its videos from three hours ago, and one comment that is already in the store. */
function seedVideos(database: string): void {
	using db = new Database(database)
	const now = Date.now()

	db.query(
		'insert into channels (id, title, deleted, createdAt, refreshedAt) values (?, ?, 0, ?, ?)',
	).run(FORMATTING_CHANNEL, 'Formatting', now, now)

	for (const id of FORMATTING_VIDEOS) {
		db.query(
			`insert into videos (id, channelId, title, type, duration, views, publishedAt, updatedAt)
			 values (?, ?, ?, 'video', 600, 1234, ?, ?)`,
		).run(id, FORMATTING_CHANNEL, `Formatted ${id}`, now - 3 * HOUR, now)
		db.query('insert into video_details (videoId, description, fetchedAt) values (?, ?, ?)').run(
			id,
			'',
			now,
		)
	}

	db.query(
		`insert into comments (id, videoId, authorId, authorName, verified, authorIsChannelOwner, likeCount,
			hearted, isPinned, content, runs, publishedText, publishedAt, replyCount, repliesToken, fetchedAt)
		 values ('UgxFormatting', ?, ?, 'Reader', 0, 0, '11', 0, 0, 'Hello', '[{"text":"Hello"}]',
			'3 years ago', ?, '4', 'token', ?)`,
	).run(COMMENTED, FORMATTING_CHANNEL, Date.UTC(2023, 2, 5), now)
	db.query(
		`insert into comment_lists (videoId, list, commentCount, disabled, size, fetchedAt)
		 values (?, 'top', 3, 0, 1, ?)`,
	).run(COMMENTED, now)
	db.query(
		"insert into comment_list_items (videoId, list, position, commentId) values (?, 'top', 0, 'UgxFormatting')",
	).run(COMMENTED)
}

/** Registers a user who follows the channel, has watched a video, and keeps all three in a playlist. */
export async function signUpWithLibrary(page: Page, database: string): Promise<{ list: string }> {
	const user = credentialsFactory.build()

	await register(page, user)

	using db = new Database(database)

	const { id: userId } = db
		.query<{ id: string }, [string]>('select id from users where username = ?')
		.get(user.username) ?? { id: '' }

	const list = 'IVPLformattingE2eTest0000000000000000'
	const eveningInUtc = Date.UTC(2026, 2, 5, 20)

	db.query('insert into subscriptions (userId, channelId, createdAt) values (?, ?, ?)').run(
		userId,
		FORMATTING_CHANNEL,
		Date.now(),
	)
	db.query(
		`insert into playlists (id, userId, title, privacy, createdAt, updatedAt)
		 values (?, ?, 'Formatted list', 'private', ?, ?)`,
	).run(list, userId, eveningInUtc, eveningInUtc)

	for (const [index, videoId] of FORMATTING_VIDEOS.entries()) {
		db.query(
			'insert into playlist_videos (playlistId, videoId, rank, addedAt) values (?, ?, ?, ?)',
		).run(list, videoId, `a${index}`, eveningInUtc)
	}

	// Adding a video moves it to now
	db.query('update playlists set updatedAt = ? where id = ?').run(eveningInUtc, list)

	db.query(
		'insert into playlist_videos (playlistId, videoId, rank, addedAt) values (?, ?, ?, ?)',
	).run(`HL${userId}`, FORMATTING_VIDEOS[0], 'a0', eveningInUtc)
	await page.getByRole('button', { name: 'Skip setup' }).click()
	await expect(page).toHaveURL(/\/$/u)

	return { list }
}

/** Starts the built app with a database of its own, the unfinished Arabic catalog and no way out to YouTube. */
export async function startFormattingInstance(): Promise<{
	origin: string
	database: string
	stop: () => Promise<void>
}> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	const directory = await mkdtemp(join(tmpdir(), 'sousvide-formatting-'))
	const database = join(directory, 'test.db')
	const origin = `http://127.0.0.1:${port}`

	const server = spawn(
		[execPath, '--preload', './tests/e2e/setup/formatting-youtube.ts', './src/start.ts'],
		{
			env: {
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: `${port}`,
				SOUSVIDE_DATABASE_PATH: database,
				SOUSVIDE_ACCESS: 'public',
				SOUSVIDE_REGISTRATION: 'open',
				SOUSVIDE_ENABLE_AISLIST: 'off',
				SOUSVIDE_TRUST_PROXY: '127.0.0.1',
				E2E_LOCALES: 'ar',
			},
			stdout: 'ignore',
			// Every lookup it is refused is logged as an error
			stderr: 'ignore',
		},
	)

	async function stop() {
		server.kill('SIGKILL')
		await server.exited
		await rm(directory, { recursive: true, force: true })
	}

	try {
		await expect(async () => {
			const response = await fetch(`${origin}/signin`)

			expect(response.status).toBe(200)
		}).toPass({ timeout: 30_000 })
		seedVideos(database)
	} catch (error) {
		await stop()

		throw error
	}

	return { origin, database, stop }
}
