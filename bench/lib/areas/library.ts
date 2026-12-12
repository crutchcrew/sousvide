import { Database } from 'bun:sqlite'
import { Buffer } from 'node:buffer'

import type { Case } from '../case'
import { BASE_URL, PERF_USER, seededUserId } from '../env'
import { benchVideoId } from './common'

/** The long playlist `library-read` pages through: the first seeded user's, 2,000 videos. */
export const LONG_PLAYLIST = 'PLbench-long'

/** `'a0'`…`'az'` then `'b00'`…`'bzz'`: valid fractional-indexing keys in ascending order. */
export function rankKeys(count: number): string[] {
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
export function playlistCursor(playlistId: string, rank: string): string {
	const json = JSON.stringify({ k: `playlist-entries:${playlistId}`, p: { rank } })

	return `sv1.${Buffer.from(json).toString('base64url')}`
}

/** Gives the first seeded user a 2,000-video playlist. */
export function seedLongPlaylist(databasePath: string): string[] {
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
export function freshDetails(databasePath: string, videoIds: string[]): void {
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
export const HEARTBEAT_USERS = 9999

/** The video user `index` watches in `library-progress`. */
export function heartbeatVideo(index: number): string {
	return benchVideoId(index % 4000)
}

/**
 * Adds users `1000`…`HEARTBEAT_USERS` (the seed has 1,000) with their system playlists, and gives
 * every heartbeat user a history row for their video, so each heartbeat updates a position.
 */
export function seedHeartbeatUsers(databasePath: string): void {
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

/** `api:library`: a long playlist, playlist writes and the watch heartbeat. */
export const libraryCases: Case[] = [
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
]
