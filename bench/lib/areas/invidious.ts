import type { Case } from '../case'
import { BASE_URL } from '../env'
import { benchVideoId } from './common'
import {
	freshDetails,
	HEARTBEAT_USERS,
	heartbeatVideo,
	LONG_PLAYLIST,
	seedHeartbeatUsers,
	seedLongPlaylist,
} from './library'

/** `api:invidious-auth`: the Invidious library reads and a watch. */
export const invidiousCases: Case[] = [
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
