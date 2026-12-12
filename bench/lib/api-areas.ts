/*
 * The M3 API areas the engine answers itself (`api:<area>`, engine/README.md, "The API routes"):
 * one read-heavy and one write-heavy case per area, the same requests whichever stack answers.
 */
import { Database } from 'bun:sqlite'

import type { Case } from './case'
import { BASE_URL, PERF_USER, seededUserId } from './env'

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
]
