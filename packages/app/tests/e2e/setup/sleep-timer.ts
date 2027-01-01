import { serve, spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { expect } from '@playwright/test'

import { FIRST_VIDEO, PLAYLIST, SECOND_VIDEO } from './sleep-timer-videos'

/** Videos nobody can watch here, by the column of `videos` that says why. */
const UNWATCHABLE = {
	membersOnly: 'lockMembrVA',
	unavailable: 'lockGoneVdA',
	scheduledAt: 'lockLaterVA',
} as const

/** The playlist's videos in order; `mixed` puts ones that can't be watched before and between them. */
function seedPlaylist(database: string, mixed: boolean): void {
	using db = new Database(database)
	const now = Date.now()
	const channelId = 'UCSleepTimerE2eTest00000'

	db.query(
		'insert into users (id, username, passwordHash, createdAt, updatedAt) values (?, ?, ?, ?, ?)',
	).run('sleeptimerowner0', 'sleeper', '', now, now)
	db.query('insert into channels (id, title, deleted, createdAt) values (?, ?, 0, ?)').run(
		channelId,
		'Offline channel',
		now,
	)
	db.query(
		`insert into playlists (id, userId, title, description, privacy, videoCount, createdAt, updatedAt)
		 values (?, 'sleeptimerowner0', 'Bedtime', '', 'unlisted', 0, ?, ?)`,
	).run(PLAYLIST, now, now)

	const { membersOnly, unavailable, scheduledAt } = UNWATCHABLE

	const videoIds = mixed
		? [membersOnly, FIRST_VIDEO, unavailable, scheduledAt, SECOND_VIDEO]
		: [FIRST_VIDEO, SECOND_VIDEO]

	for (const [index, id] of videoIds.entries()) {
		db.query(
			`insert into videos (id, channelId, title, type, duration, views, publishedAt, updatedAt)
			 values (?, ?, ?, 'video', 600, 1000, ?, ?)`,
		).run(id, channelId, `Offline ${id}`, now, now)
		db.query('insert into video_details (videoId, description, fetchedAt) values (?, ?, ?)').run(
			id,
			'',
			now,
		)
		db.query(
			'insert into playlist_videos (playlistId, videoId, rank, addedAt) values (?, ?, ?, ?)',
		).run(PLAYLIST, id, `a${index}`, now)
	}

	db.query('update videos set membersOnly = 1 where id = ?').run(membersOnly)
	db.query('update videos set unavailable = 1 where id = ?').run(unavailable)
	db.query('update videos set scheduledAt = ? where id = ?').run(now + 86_400_000, scheduledAt)
}

/** Starts the built app with a playlist in a database of its own, and no way out to YouTube. */
export async function startSleepTimerInstance({ mixed = false } = {}): Promise<{
	baseURL: string
	stop: () => Promise<void>
}> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	const dir = await mkdtemp(join(tmpdir(), 'sousvide-sleep-timer-'))
	const database = join(dir, 'test.db')
	const baseURL = `http://127.0.0.1:${port}`

	const server = spawn(
		[execPath, '--preload', './tests/e2e/setup/sleep-timer-youtube.ts', './src/start.ts'],
		{
			env: {
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: `${port}`,
				SOUSVIDE_DATABASE_PATH: database,
				SOUSVIDE_ACCESS: 'public',
				SOUSVIDE_ENABLE_AISLIST: 'off',
			},
			stdout: 'ignore',
			// Every lookup it is refused is logged as an error.
			stderr: 'ignore',
		},
	)

	async function stop() {
		server.kill('SIGKILL')
		await server.exited
		await rm(dir, { recursive: true, force: true })
	}

	try {
		await expect(async () => {
			const response = await fetch(`${baseURL}/healthz`)

			expect(response.ok).toBe(true)
		}).toPass({ timeout: 30_000 })
		seedPlaylist(database, mixed)
	} catch (error) {
		await stop()

		throw error
	}

	return { baseURL, stop }
}
