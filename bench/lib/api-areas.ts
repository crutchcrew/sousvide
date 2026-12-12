/*
 * The M3 API areas the engine answers itself (`api:<area>`, engine/README.md, "The API routes"):
 * one read-heavy and one write-heavy case per area, the same requests whichever stack answers.
 */
import { Database } from 'bun:sqlite'

import type { Case } from './case'
import { BASE_URL, PERF_USER } from './env'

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

/** The M3 API areas the engine answers itself (`api:<area>`): one read and one write case each. */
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
]
