/*
 * Page latency while the database maintenance jobs run (audit 22): cache-prune over idle channels,
 * then db-maintenance (PRAGMA optimize, WAL checkpoint, a verified backup: VACUUM INTO in TS, the
 * online backup API behind the engine).
 */
import { sleep } from 'bun'

import type { Case, Context } from './case'
import { addIdleChannels } from './database'
import { responseJson } from './json'
import type { LoadResult } from './load'
import { type Numbers, percentile } from './stats'

/** The part of the runner's JobStats this reads. */
interface JobStats {
	consecutiveFailures: number
}

interface JobRun {
	ok: boolean
	start: number
	end: number
}

function now(): number {
	return performance.timeOrigin + performance.now()
}

async function triggerJob(ctx: Context, name: string): Promise<JobRun> {
	const start = now()

	const response = await fetch(`${ctx.baseURL}/api/bench/jobs/${name}`, {
		method: 'POST',
		headers: { cookie: await ctx.cookie(), origin: ctx.baseURL },
		signal: AbortSignal.timeout(120_000),
	})

	const end = now()
	const stats = await responseJson<JobStats>(response)

	return { ok: response.ok && stats.consecutiveFailures === 0, start, end }
}

/** Latency of the requests that overlap a job window, and of the rest. */
function splitByWindows(load: LoadResult, windows: [number, number][]): Numbers {
	const during: number[] = []
	const outside: number[] = []

	for (const [index, start] of load.starts.entries()) {
		const latency = load.latencies[index] ?? 0
		const overlaps = windows.some(([from, to]) => start < to && start + latency > from)

		if (overlaps) {
			during.push(latency)
		} else {
			outside.push(latency)
		}
	}

	during.sort((first, second) => first - second)
	outside.sort((first, second) => first - second)

	return {
		duringRequests: during.length,
		duringP50: percentile(during, 50),
		duringP99: percentile(during, 99),
		duringMax: during.at(-1) ?? Number.NaN,
		outsideP50: percentile(outside, 50),
		outsideP99: percentile(outside, 99),
		outsideMax: outside.at(-1) ?? Number.NaN,
	}
}

export const maintenance: Case = {
	name: 'maintenance/history-page',
	description:
		'GET /feed/history, 2 connections, while cache-prune (3 idle channels × 100 videos, audit 22) and then db-maintenance (optimize, checkpoint, a verified backup) run',
	connections: 2,
	warmupMs: 2000,
	durationMs: 12_000,
	setup: async (ctx) => ({
		requests: [
			{ path: '/feed/history', headers: { cookie: await ctx.cookie(), accept: 'text/html' } },
		],
	}),
	run: (ctx, run) => {
		// Each run's own idle channels: the previous run's prune removed the last ones.
		addIdleChannels(ctx.databasePath, { tag: `r${run}`, channels: 3, videos: 100 })

		return {
			during: async () => {
				await sleep(2000)
				const prune = await triggerJob(ctx, 'cache-prune')
				await sleep(1000)
				const backup = await triggerJob(ctx, 'db-maintenance')

				return {
					cachePruneMs: prune.end - prune.start,
					dbMaintenanceMs: backup.end - backup.start,
					jobsFailed: Number(!prune.ok) + Number(!backup.ok),
					pruneStart: prune.start,
					pruneEnd: prune.end,
					backupStart: backup.start,
					backupEnd: backup.end,
				}
			},
			analyze: (load, during) => {
				const { pruneStart = 0, pruneEnd = 0, backupStart = 0, backupEnd = 0, ...kept } = during

				// Each job on its own too: they can run in different processes (engine/README.md)
				const prune = splitByWindows(load, [[pruneStart, pruneEnd]])
				const backup = splitByWindows(load, [[backupStart, backupEnd]])

				return {
					...kept,
					...splitByWindows(load, [
						[pruneStart, pruneEnd],
						[backupStart, backupEnd],
					]),
					pruneRequests: prune.duringRequests ?? Number.NaN,
					pruneP99: prune.duringP99 ?? Number.NaN,
					pruneMax: prune.duringMax ?? Number.NaN,
					backupRequests: backup.duringRequests ?? Number.NaN,
					backupP99: backup.duringP99 ?? Number.NaN,
					backupMax: backup.duringMax ?? Number.NaN,
				}
			},
		}
	},
}
