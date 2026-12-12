import { Database } from 'bun:sqlite'
/*
 * The M3 API areas the engine answers itself (`api:<area>`, engine/README.md, "The API routes"):
 * one read-heavy and one write-heavy case per area, the same requests whichever stack answers.
 */
import { Buffer } from 'node:buffer'

import type { Case } from './case'
import { BASE_URL, PERF_USER, seededUserId } from './env'
import { importsRead, importsWrite } from './imports-bench'

/** A video id `videoIdParam` accepts (its last character is one of sixteen), from a number. */
function benchVideoId(index: number): string {
	return `perf${String(index).padStart(6, '0')}0`
}

/**
 * Gives the first seeded user 60 hidden videos and 20 hidden channels, and as many feedback marks,
 * so the lists have rows to join. Written while the server runs, as `addIdleChannels` does.
 */
function seedMarks(databasePath: string): void {
	const database = new Database(databasePath)

	try {
		database.run('PRAGMA busy_timeout = 5000')
		const now = Date.now()

		database.transaction(() => {
			for (let index = 0; index < 60; index += 1) {
				const at = now - index * 1000
				database.run(
					'INSERT OR IGNORE INTO hidden_videos (userId, videoId, createdAt) VALUES (?, ?, ?)',
					[PERF_USER.id, `perf${String(index * 20).padStart(7, '0')}`, at],
				)
				database.run(
					"INSERT OR IGNORE INTO feed_feedback (userId, kind, targetId, createdAt) VALUES (?, 'video', ?, ?)",
					[PERF_USER.id, `perf${String(index * 20 + 1).padStart(7, '0')}`, at],
				)
			}

			for (let index = 0; index < 20; index += 1) {
				const channel = `UC${String(1000 + index).padStart(22, '0')}`
				const at = now - index * 1000
				database.run(
					'INSERT OR IGNORE INTO hidden_channels (userId, channelId, createdAt) VALUES (?, ?, ?)',
					[PERF_USER.id, channel, at],
				)
				database.run(
					"INSERT OR IGNORE INTO feed_feedback (userId, kind, targetId, createdAt) VALUES (?, 'channel', ?, ?)",
					[PERF_USER.id, `UC${String(1500 + index).padStart(22, '0')}`, at],
				)
				database.run(
					"UPDATE channels SET avatarUrl = 'https://yt3.ggpht.com/ytc/bench' || id || '=s88-c-k-c0x00ffffff-no-rj' WHERE id = ?",
					[channel],
				)
			}
		})()
	} finally {
		database.close()
	}
}

/** A seeded channel id, `UC` and the number on 22 digits. */
function benchChannelId(index: number): string {
	return `UC${String(index).padStart(22, '0')}`
}

/** Seeded user N subscribes to channels `(17 N + s) % 2000`, s < 300 (`perf/seed.ts`). */
function seededSubscriptions(user: number): string[] {
	return Array.from({ length: 300 }, (_, slot) => benchChannelId((user * 17 + slot) % 2000))
}

/**
 * Runs `work` on the run's database while the server keeps it open, as `seedMarks` does, then
 * checkpoints, so the measured run doesn't pay for the WAL a reset between runs left behind.
 */
function withDatabase(databasePath: string, work: (database: Database) => void): void {
	const database = new Database(databasePath)

	try {
		database.run('PRAGMA busy_timeout = 5000')
		database.transaction(() => {
			work(database)
		})()
		database.run('PRAGMA wal_checkpoint(TRUNCATE)')
	} finally {
		database.close()
	}
}

/** The seeded users whose subscriptions `subscriptions-write` deletes: 500 users × 300 channels. */
const UNSUBSCRIBERS = { first: 300, count: 500 }

/** Puts back every subscription `subscriptions-write` deleted. */
function resubscribe(databasePath: string): void {
	withDatabase(databasePath, (database) => {
		const insert = database.prepare(
			'INSERT OR IGNORE INTO subscriptions (userId, channelId, createdAt) VALUES (?, ?, ?)',
		)

		const now = Date.now()

		for (
			let user = UNSUBSCRIBERS.first;
			user < UNSUBSCRIBERS.first + UNSUBSCRIBERS.count;
			user += 1
		) {
			for (const channel of seededSubscriptions(user)) {
				insert.run(seededUserId(user), channel, now)
			}
		}
	})
}

/** `feed-click`: the first user saw each of 16 384 videos 16 times, an hour apart. */
const CLICKS = { videos: 16_384, impressions: 16 }

function seedImpressions(databasePath: string): void {
	withDatabase(databasePath, (database) => {
		const insert = database.prepare(
			"INSERT INTO feed_events (userId, videoId, channelId, source, position, shownAt) VALUES (?, ?, ?, 'recommendation', ?, ?)",
		)

		const now = Date.now()

		for (let video = 0; video < CLICKS.videos; video += 1) {
			for (let shown = 0; shown < CLICKS.impressions; shown += 1) {
				insert.run(
					PERF_USER.id,
					benchVideoId(video),
					benchChannelId(video % 2000),
					(video + shown) % 60,
					now - (shown * CLICKS.videos + video) * 1000,
				)
			}
		}
	})
}

/** Makes every impression of `feed-click` unclicked again, so each run clicks fresh ones. */
function unclick(databasePath: string): void {
	withDatabase(databasePath, (database) => {
		database.run(
			'UPDATE feed_events SET clickedAt = NULL WHERE userId = ? AND clickedAt IS NOT NULL',
			[PERF_USER.id],
		)
	})
}

/** The M3 API areas the engine answers itself (`api:<area>`): one read and one write case each. */
/** The long playlist `library-read` pages through: the first seeded user's, 2,000 videos. */
const LONG_PLAYLIST = 'PLbench-long'

/** `'a0'`…`'az'` then `'b00'`…`'bzz'`: valid fractional-indexing keys in ascending order. */
function rankKeys(count: number): string[] {
	const digits = Array.from({ length: 62 }, (_, index) =>
		'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.charAt(index),
	)

	const keys = digits.map((digit) => `a${digit}`)

	for (const first of digits) {
		for (const second of digits) {
			keys.push(`b${first}${second}`)
		}
	}

	return keys.slice(0, count)
}

/** `encodeCursor('playlist-entries:<id>', { rank })`, the page after `rank`. */
function playlistCursor(playlistId: string, rank: string): string {
	const json = JSON.stringify({ k: `playlist-entries:${playlistId}`, p: { rank } })

	return `sv1.${Buffer.from(json).toString('base64url')}`
}

/** Gives the first seeded user a 2,000-video playlist. */
function seedLongPlaylist(databasePath: string): string[] {
	const database = new Database(databasePath)
	const keys = rankKeys(2000)

	try {
		database.run('PRAGMA busy_timeout = 5000')
		const now = Date.now()

		database.transaction(() => {
			database.run(
				"INSERT OR IGNORE INTO playlists (id, userId, kind, title, privacy, createdAt, updatedAt) VALUES (?, ?, NULL, 'Bench long', 'private', ?, ?)",
				[LONG_PLAYLIST, PERF_USER.id, now, now],
			)

			for (const [index, key] of keys.entries()) {
				database.run(
					'INSERT OR IGNORE INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES (?, ?, ?, ?)',
					[LONG_PLAYLIST, benchVideoId(index), key, now - index * 1000],
				)
			}
		})()
	} finally {
		database.close()
	}

	return keys
}

/**
 * Marks the videos the bench writes as fetched just now: Bun then skips its YouTube refresh before
 * a library write, as it does for any video fetched in the last six hours, and both stacks measure
 * the write itself.
 */
function freshDetails(databasePath: string, videoIds: string[]): void {
	const database = new Database(databasePath)

	try {
		database.run('PRAGMA busy_timeout = 5000')
		const now = Date.now()

		database.transaction(() => {
			for (const videoId of videoIds) {
				database.run('UPDATE video_details SET fetchedAt = ? WHERE videoId = ?', [now, videoId])
			}
		})()
	} finally {
		database.close()
	}
}

/** Users `1`…`HEARTBEAT_USERS`: the `progress` limit (60, then 1/s per user) must not be measured. */
const HEARTBEAT_USERS = 9999

/** The video user `index` watches in `library-progress`. */
function heartbeatVideo(index: number): string {
	return benchVideoId(index % 4000)
}

/**
 * Adds users `1000`…`HEARTBEAT_USERS` (the seed has 1,000) with their system playlists, and gives
 * every heartbeat user a history row for their video, so each heartbeat updates a position.
 */
function seedHeartbeatUsers(databasePath: string): void {
	const database = new Database(databasePath)

	try {
		database.run('PRAGMA busy_timeout = 5000')
		const now = Date.now()

		database.transaction(() => {
			for (let index = 1; index <= HEARTBEAT_USERS; index += 1) {
				const userId = seededUserId(index)

				if (index >= 1000) {
					database.run(
						"INSERT OR IGNORE INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES (?, ?, '', ?, ?)",
						[userId, `bench_user_${index}`, now, now],
					)

					for (const [prefix, kind, title] of [
						['WL', 'watch_later', 'Watch later'],
						['LL', 'liked', 'Liked videos'],
						['HL', 'history', 'History'],
					] as const) {
						database.run(
							'INSERT OR IGNORE INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
							[`${prefix}${userId}`, userId, kind, title, now, now],
						)
					}
				}

				database.run(
					"INSERT OR IGNORE INTO playlist_videos (playlistId, videoId, rank, addedAt, progress) VALUES (?, ?, 'Zz', ?, 120)",
					[`HL${userId}`, heartbeatVideo(index), now],
				)
			}
		})()
	} finally {
		database.close()
	}
}

export const apiAreas: Case[] = [
	{
		name: 'api-areas/hidden-read',
		description:
			'GET /api/hidden and GET /api/feed/feedback (80 rows each, signed avatars), 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			seedMarks(ctx.databasePath)
			const headers = { cookie: await ctx.cookie(), accept: 'application/json' }

			return {
				requests: [
					{ path: '/api/hidden', headers },
					{ path: '/api/feed/feedback', headers },
				],
			}
		},
	},
	{
		name: 'api-areas/hidden-write',
		description:
			'PUT then DELETE /api/hidden/videos/<id> over 64 videos (one SQLite write each), 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			const headers = { cookie: await ctx.cookie(), origin: BASE_URL }

			return {
				requests: Array.from({ length: 64 }, (_, index) => benchVideoId(index)).flatMap((id) => [
					{ path: `/api/hidden/videos/${id}`, method: 'PUT', headers },
					{ path: `/api/hidden/videos/${id}`, method: 'DELETE', headers },
				]),
			}
		},
	},
	{
		name: 'api-areas/subscriptions-read',
		description:
			'GET /api/subscriptions (300 channels sorted by localeCompare, signed avatars), 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			withDatabase(ctx.databasePath, (database) => {
				for (const channel of seededSubscriptions(0)) {
					database.run(
						"UPDATE channels SET avatarUrl = 'https://yt3.ggpht.com/ytc/bench' || id || '=s88-c-k-c0x00ffffff-no-rj' WHERE id = ?",
						[channel],
					)
				}
			})
			const headers = { cookie: await ctx.cookie(), accept: 'application/json' }

			return { requests: [{ path: '/api/subscriptions', headers }] }
		},
	},
	{
		name: 'api-areas/subscriptions-write',
		description:
			'DELETE /api/subscriptions/<id> across 500 users × 300 subscriptions (one SQLite delete each; re-subscribed before every run), 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			const { cookies } = await ctx.mint(UNSUBSCRIBERS.first, UNSUBSCRIBERS.count)
			const channels = cookies.map((_, index) => seededSubscriptions(UNSUBSCRIBERS.first + index))

			// Slot-major, so consecutive requests are different users' rows
			return {
				requests: Array.from({ length: 300 }, (_, slot) =>
					cookies.map((cookie, index) => ({
						path: `/api/subscriptions/${channels[index]?.[slot] ?? ''}`,
						method: 'DELETE',
						headers: { cookie, origin: BASE_URL },
					})),
				).flat(),
			}
		},
		// The subscribe half is Bun's (it needs YouTube): put the rows back in SQL instead
		run: (ctx) => {
			resubscribe(ctx.databasePath)

			return {}
		},
	},
	{
		name: 'api-areas/feed-click',
		description:
			'POST /api/feed/click over 16 384 shown videos (the latest unclicked impression and the daily counter, one transaction), 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			seedImpressions(ctx.databasePath)

			// What `navigator.sendBeacon` sends
			const headers = {
				cookie: await ctx.cookie(),
				origin: BASE_URL,
				'content-type': 'text/plain;charset=UTF-8',
			}

			return {
				requests: Array.from({ length: CLICKS.videos }, (_, video) => ({
					path: '/api/feed/click',
					method: 'POST',
					headers,
					body: JSON.stringify({ videoId: benchVideoId(video) }),
				})),
			}
		},
		run: (ctx) => {
			unclick(ctx.databasePath)

			return {}
		},
	},
	{
		name: 'api-areas/library-read',
		description:
			'GET a 2,000-video playlist (page 1 and a cursor page, 100 entries each) and GET /api/playlists?items=5, 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			const keys = seedLongPlaylist(ctx.databasePath)
			const headers = { cookie: await ctx.cookie(), accept: 'application/json' }

			return {
				requests: [
					{ path: `/api/playlists/${LONG_PLAYLIST}`, headers },
					{
						path: `/api/playlists/${LONG_PLAYLIST}?cursor=${playlistCursor(LONG_PLAYLIST, keys[999] ?? '')}`,
						headers,
					},
					{ path: '/api/playlists?items=5', headers },
				],
			}
		},
	},
	{
		name: 'api-areas/library-write',
		description:
			'PUT then DELETE /api/playlists/WL/videos/<id> over 64 videos (a transaction each), 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			const ids = Array.from({ length: 64 }, (_, index) => benchVideoId(3000 + index))
			freshDetails(ctx.databasePath, ids)
			const headers = { cookie: await ctx.cookie(), origin: BASE_URL }

			return {
				requests: ids.flatMap((id) => [
					{ path: `/api/playlists/WL/videos/${id}`, method: 'PUT', headers },
					{ path: `/api/playlists/WL/videos/${id}`, method: 'DELETE', headers },
				]),
			}
		},
	},
	{
		name: 'api-areas/library-progress',
		description:
			'PATCH /api/watch/<id> {"progress"} (the player heartbeat) across 9,999 users, 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			seedHeartbeatUsers(ctx.databasePath)
			const minted = await ctx.mint(1, HEARTBEAT_USERS)

			return {
				requests: minted.cookies.map((cookie, offset) => ({
					path: `/api/watch/${heartbeatVideo(offset + 1)}`,
					method: 'PATCH',
					headers: { cookie, origin: BASE_URL, 'content-type': 'application/json' },
					body: JSON.stringify({ progress: 30 + (offset % 500) }),
				})),
			}
		},
	},
	{
		name: 'api-areas/account-read',
		description: 'GET /api/account (the user and preferences) and GET /api/instance, 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			const headers = { cookie: await ctx.cookie(), accept: 'application/json' }

			return {
				requests: [
					{ path: '/api/account', headers },
					{ path: '/api/instance', headers: { accept: 'application/json' } },
				],
			}
		},
	},
	{
		name: 'api-areas/account-write',
		description:
			'PATCH /api/account/preferences, the playback speed back and forth (one SQLite write and a cache invalidation each), 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			const headers = {
				cookie: await ctx.cookie(),
				origin: BASE_URL,
				'content-type': 'application/json',
			}

			return {
				requests: [1.25, 1.5].map((speed) => ({
					path: '/api/account/preferences',
					method: 'PATCH',
					headers,
					body: JSON.stringify({ speed }),
				})),
			}
		},
	},
	{
		name: 'api-areas/account-refresh',
		description:
			'POST /api/auth/refresh with 256 app sessions’ tokens: 60 rotate, the rest meet the per-address bucket (60, then 1/s) and answer 429, 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			const now = Date.now()

			const tokens = Array.from(
				{ length: 256 },
				(_, index) => `benchRefreshToken${String(index).padStart(26, '0')}`,
			)

			// Stored as the app stores them: the SHA-256 of the token in hex
			const hashes = await Promise.all(
				tokens.map(async (token) =>
					new Uint8Array(
						await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)),
					).toHex(),
				),
			)

			const database = new Database(ctx.databasePath)

			try {
				database.run('PRAGMA busy_timeout = 5000')
				database.transaction(() => {
					for (const [index, hash] of hashes.entries()) {
						const session = `benchRefreshSession${String(index).padStart(5, '0')}`

						database.run(
							"INSERT OR IGNORE INTO sessions (id, userId, expiresAt, createdAt, lastUsedAt, client) VALUES (?, ?, ?, ?, ?, 'ios')",
							[session, PERF_USER.id, now + 86_400_000, now, now],
						)
						database.run(
							'INSERT OR IGNORE INTO refresh_tokens (hash, sessionId, createdAt) VALUES (?, ?, ?)',
							[hash, session, now],
						)
					}
				})()
			} finally {
				database.close()
			}

			return {
				requests: tokens.map((refreshToken) => ({
					path: '/api/auth/refresh',
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ refreshToken }),
				})),
			}
		},
	},
	importsRead,
	importsWrite,
	{
		name: 'api-areas/invidious-read',
		description:
			'GET /api/v1/auth/playlists, /history (100 ids), /feed and /playlists/<id> (100 of 2,000 entries) with the session cookie, 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			seedLongPlaylist(ctx.databasePath)
			const headers = { cookie: await ctx.cookie(), accept: 'application/json' }

			return {
				requests: [
					{ path: '/api/v1/auth/playlists', headers },
					{ path: '/api/v1/auth/history', headers },
					{ path: '/api/v1/auth/feed', headers },
					{ path: `/api/v1/auth/playlists/${LONG_PLAYLIST}`, headers },
				],
			}
		},
	},
	{
		name: 'api-areas/invidious-write',
		description:
			'POST /api/v1/auth/history/<id> (a watch: the `progress` limit and a transaction) across 9,999 users, 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => {
			seedHeartbeatUsers(ctx.databasePath)
			freshDetails(
				ctx.databasePath,
				Array.from({ length: 4000 }, (_, index) => benchVideoId(index)),
			)
			const minted = await ctx.mint(1, HEARTBEAT_USERS)

			return {
				requests: minted.cookies.map((cookie, offset) => ({
					path: `/api/v1/auth/history/${heartbeatVideo(offset + 1)}`,
					method: 'POST',
					headers: { cookie, origin: BASE_URL },
				})),
			}
		},
	},
]
