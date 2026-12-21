import { argv, env, file, password } from 'bun'
import { resolve } from 'node:path'

import { invariant } from '@crutchcrew/invariant'
import { generateNKeysBetween } from 'fractional-indexing'

import { systemPlaylistId, systemPlaylists } from '../src/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '../src/server/db/schema/users'

export const seededUserId = 'perf000000000000'

export const seededVideoId = 'perf0000000'

/** The channel of `seededVideoId`: video `n` belongs to channel `floor(n / 20)`. */
export const seededChannelId = `UC${'0'.repeat(22)}`

if (import.meta.main) {
	// oxlint-disable-next-line eslint/prefer-destructuring
	const path = argv[2]

	if (!path) {
		throw new Error('Usage: bun perf/seed.ts <fresh-database-path>')
	}

	if (await file(path).exists()) {
		throw new Error(`Refusing to overwrite existing database: ${path}`)
	}

	env.SOUSVIDE_DATABASE_PATH = resolve(path)
	env.SOUSVIDE_MIGRATIONS_PATH = new URL('../src/db/migrations', import.meta.url).pathname
	// Import after setting the path: the app owns schema creation, migrations and SQLite pragmas.
	const { sqlite } = await import('../src/server/db')
	const start = performance.now()
	const now = Date.now()
	// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
	const channelId = (n: number) => `UC${`${n}`.padStart(22, '0')}`
	// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
	const videoId = (n: number) => `perf${`${n}`.padStart(7, '0')}`
	// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
	const userId = (n: number) => `perf${`${n}`.padStart(12, '0')}`
	const passwordHash = await password.hash('perf-password-123')
	// Established users: an unfinished welcome flow would send sign-in to /welcome instead of home.
	const preferences = JSON.stringify({ ...DEFAULT_PREFERENCES, onboarded: true })

	try {
		const user = sqlite.prepare(
			'INSERT INTO users (id, username, passwordHash, preferences, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
		)

		const channel = sqlite.prepare(
			'INSERT INTO channels (id, title, handle, hasStreams, refreshedAt, createdAt) VALUES (?, ?, ?, 0, ?, ?)',
		)

		const video = sqlite.prepare(
			'INSERT INTO videos (id, channelId, title, duration, views, publishedAt, updatedAt) VALUES (?, ?, ?, 600, ?, ?, ?)',
		)

		const details = sqlite.prepare(
			'INSERT INTO video_details (videoId, description, fetchedAt) VALUES (?, ?, ?)',
		)

		const playlist = sqlite.prepare(
			'INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
		)

		const subscription = sqlite.prepare(
			'INSERT INTO subscriptions (userId, channelId, createdAt) VALUES (?, ?, ?)',
		)

		const history = sqlite.prepare(
			'INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt, progress) VALUES (?, ?, ?, ?, 120)',
		)

		sqlite.transaction(() => {
			for (let c = 0; c < 2000; c += 1) {
				// `refresh-channels` only selects channels older than 45 minutes. No stubs for backfill.
				channel.run(channelId(c), `Performance channel ${c}`, `perf-channel-${c}`, now, now)

				for (let v = 0; v < 20; v += 1) {
					const id = videoId(c * 20 + v)
					video.run(
						id,
						channelId(c),
						`Performance video ${c * 20 + v}`,
						1000 + v * 100,
						now - v * 86_400_000,
						now,
					)
					details.run(id, 'Synthetic performance video', now)
				}
			}

			for (let u = 0; u < 1000; u += 1) {
				const id = userId(u)
				user.run(id, `perf_user_${u}`, passwordHash, preferences, now, now)

				for (const row of systemPlaylists(id)) {
					playlist.run(row.id, id, row.kind, row.title, now, now)
				}

				for (let s = 0; s < 300; s += 1) {
					subscription.run(id, channelId((u * 17 + s) % 2000), now)
				}

				const historyId = systemPlaylistId(id, 'history')

				// The newest watch first: `a0`…`az`, then `b00`…, are valid keys in ascending order.
				const ranks = generateNKeysBetween(null, null, 100)

				for (let h = 0; h < 100; h += 1) {
					history.run(historyId, videoId((u * 100 + h) % 40_000), ranks[h], now - h * 60_000)
				}
			}
		})()
		sqlite.run('ANALYZE')
		invariant.log(
			`Seeded 1,000 users, 2,000 channels, 40,000 videos, 300,000 subscriptions and 100,000 history rows in ${((performance.now() - start) / 1000).toFixed(2)} s`,
		)
	} finally {
		sqlite.close()
	}
}
