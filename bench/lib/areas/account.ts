import { Database } from 'bun:sqlite'

import type { Case } from '../case'
import { BASE_URL, PERF_USER } from '../env'

/** `api:account`: the account read, a preferences write and token refresh. */
export const accountCases: Case[] = [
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
