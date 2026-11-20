// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { and, asc, eq, inArray, isNull, lt, or } from 'drizzle-orm'
import { Utils } from 'youtubei.js'

import { mapLimit } from '#/server/cache'
import { refreshChannel } from '#/server/channel'
import { db as defaultDb } from '#/server/db'
import { subscriptionsTable } from '#/server/db/schema/library'
import { channelsTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import { registerJob, tick } from '#/server/jobs/runner'
import { collect, gauge } from '#/server/metrics'

const MINUTE = 60_000

const HOUR = 60 * MINUTE

const DAY = 24 * HOUR

/**
 * A channel is due again this long after its last refresh. Matches Invidious's
 * `channel_refresh_interval` default, so feeds pick up uploads at the same pace.
 */
export const REFRESH_INTERVAL_MS = 30 * MINUTE

/*
 * Throughput: 60 channels per 2-minute tick is 900 per 30-minute interval, 3x what a single
 * interval needs for 300 subscribed channels, so backed-off channels and slow ticks don't push
 * the rest past their interval. A refresh now costs up to 3 InnerTube browse calls (channel page,
 * videos tab, streams tab) plus an RSS fetch, about 1.5 s per channel. At CONCURRENCY 3 a full
 * batch takes ~30 s of a 120 s tick, and steady state (600 channels per interval) averages
 * ~1 browse call per second, peaking at 9 in flight. The upstream guard has no rate limit, only a
 * circuit breaker (5 consecutive transport failures open it for 60 s, RSS opens after 3 for 10
 * min), so this concurrency cap is the only throttle on YouTube.
 */

/** Channels refreshed per tick, before the backoff filter removes not-yet-due ones. */
export const BATCH_SIZE = 60

export const CONCURRENCY = 3

/** Wait before the first tick after a start; up to twice this with jitter. */
const FIRST_RUN_DELAY_MS = 5000

const MAX_BACKOFF_MS = 6 * HOUR

/** A subscribed channel stale past this age (and not currently backed off) triggers the log warning. */
const BACKLOG_CUTOFF_MS = 60 * MINUTE

const BACKLOG_WARN_INTERVAL_MS = HOUR

/**
 * Two `Utils.ChannelError` responses only count as proof the channel is gone when they're at least
 * this far apart — a region block or transient alert can trip it twice within the same backoff
 * cycle (minutes apart), which used to be enough to mark a very-much-alive channel `deleted`
 * permanently.
 */
const CHANNEL_ERROR_MIN_GAP_MS = HOUR

/** A `hasStreams: false` channel is re-probed with `streams: true` this often, so one that starts
 *  streaming after being marked false isn't skipped forever. */
const STREAMS_PROBE_INTERVAL_MS = DAY

interface BackoffEntry {
	/** Total consecutive failures of any kind; drives the `2^failures` backoff delay. */
	failures: number
	nextAttemptAt: number
	/**
	 * Consecutive `Utils.ChannelError` responses specifically — a network/5xx failure in between
	 * resets this (but not `failures`) to 0, since only *consecutive* proof-the-channel-is-gone
	 * responses should mark it deleted. Track this separately from backoff timing.
	 */
	channelErrorStreak: number
	/** Epoch ms of the last `ChannelError` that was actually counted toward `channelErrorStreak`. */
	lastChannelErrorAt: number
}

/**
 * Per-channel backoff/error state. Module-scoped so it survives across ticks; an app restart just
 * forgets it, which costs at most one extra attempt per broken channel. No DB migration for it
 * (design decision) — it doesn't need to survive a restart to do its job.
 */
const backoff = new Map<string, BackoffEntry>()

let lastBacklogWarnAt = 0

/** Epoch ms of this process's first `refreshChannels` tick — see `warnBacklogIfDue`. */
let firstTickAt: number | null = null

/**
 * Epoch ms a channel's streams tab was last actually checked (`streams: true` was sent), for the
 * `hasStreams: false` re-probe above. Module-scoped like `backoff`, same restart tradeoff — no
 * schema column for it (design decision: not worth a migration for a once-a-day check).
 */
const lastStreamsCheckAt = new Map<string, number>()

/**
 * Channels with a refresh running right now, from the job or from `refreshChannelNow`. Keeps a
 * subscribe-triggered refresh and a job tick from fetching the same channel twice.
 */
const inFlight = new Set<string>()

function isDue(id: string, nowMs: number): boolean {
	const entry = backoff.get(id)

	return !entry || entry.nextAttemptAt <= nowMs
}

const backlog = gauge('refresh_backlog', 'Subscribed channels due for refresh, excluding backoff')

collect('refresh-backlog', () => {
	const nowMs = Date.now()
	const due = dueChannelsQuery(nowMs, REFRESH_INTERVAL_MS, -1, defaultDb).all()
	backlog.set(due.filter((channel) => isDue(channel.id, nowMs)).length)
})

/** Test-only: clears all module-scoped job state so it doesn't leak between test runs. */
export function resetRefreshChannelsState(): void {
	backoff.clear()
	lastBacklogWarnAt = 0
	firstTickAt = null
	lastStreamsCheckAt.clear()
	inFlight.clear()
}

/**
 * Channels due for a refresh: subscribed (by anyone), not `deleted`, and either never refreshed or
 * refreshed more than `intervalMs` ago — oldest first. Driven from `subscriptions` with `id IN
 * (SELECT channelId FROM subscriptions)` rather than an `EXISTS`/join: at 50k mostly-unsubscribed
 * channels, `EXISTS` still walks `channels_refreshed_at` in refreshedAt order applying the exists
 * filter row by row (~6ms/tick), where `IN` against the much smaller `subscriptions` table drives a
 * plain by-id lookup into `channels` (~0.13ms) — `SEARCH channels ... (id=?)` in the query plan,
 * never a scan. `IN` doesn't need `subscriptions` deduplicated: a channel with several subscribers
 * only needs to appear in the list once for the filter to match. `ORDER BY refreshedAt` is covered
 * by `channels_refreshed_at`. `limit` of `-1` (SQLite's "no limit") is used for the backlog count.
 * Exported unresolved so a test can call `.toSQL()` for an `EXPLAIN QUERY PLAN` check.
 */
// oxlint-disable-next-line eslint/max-params, typescript/explicit-module-boundary-types
export function dueChannelsQuery(now: number, intervalMs: number, limit: number, database: Db) {
	const cutoff = new Date(now - intervalMs)

	return database
		.select({
			id: channelsTable.id,
			hasStreams: channelsTable.hasStreams,
			refreshedAt: channelsTable.refreshedAt,
		})
		.from(channelsTable)
		.where(
			and(
				inArray(
					channelsTable.id,
					// oxlint-disable-next-line unicorn/max-nested-calls
					database.select({ channelId: subscriptionsTable.channelId }).from(subscriptionsTable),
				),
				eq(channelsTable.deleted, false),
				// oxlint-disable-next-line unicorn/max-nested-calls
				or(isNull(channelsTable.refreshedAt), lt(channelsTable.refreshedAt, cutoff)),
			),
		)
		.orderBy(asc(channelsTable.refreshedAt))
		.limit(limit)
}

function markChannelDeleted(id: string, database: Db): void {
	database.update(channelsTable).set({ deleted: true }).where(eq(channelsTable.id, id)).run()
	lastStreamsCheckAt.delete(id)
}

// oxlint-disable-next-line eslint/max-params
function backOff(
	id: string,
	nowMs: number,
	channelErrorStreak: number,
	lastChannelErrorAt: number,
): void {
	const failures = (backoff.get(id)?.failures ?? 0) + 1
	const delayMs = Math.min(2 ** failures * MINUTE, MAX_BACKOFF_MS)
	backoff.set(id, {
		failures,
		nextAttemptAt: nowMs + delayMs,
		channelErrorStreak,
		lastChannelErrorAt,
	})
}

/**
 * Counts a `ChannelError` toward `channelErrorStreak` only when it's at least `CHANNEL_ERROR_MIN_GAP_MS`
 * after the last one that was counted (the very first sighting always counts, having nothing to
 * compare against). A too-soon repeat doesn't reset the streak either — it's simply not fresh
 * confirmation yet, so the existing streak and gap-start are left untouched.
 */
function recordChannelError(
	id: string,
	nowMs: number,
): { streak: number; lastChannelErrorAt: number } {
	const entry = backoff.get(id)

	if (entry === undefined || nowMs - entry.lastChannelErrorAt >= CHANNEL_ERROR_MIN_GAP_MS) {
		// oxlint-disable-next-line anti-slop/no-known-value-widening
		return { streak: (entry?.channelErrorStreak ?? 0) + 1, lastChannelErrorAt: nowMs }
	}

	// oxlint-disable-next-line anti-slop/no-known-value-widening
	return { streak: entry.channelErrorStreak, lastChannelErrorAt: entry.lastChannelErrorAt }
}

// oxlint-disable-next-line anti-slop/no-unknown-returns
type Refresher = (id: string, opts: { streams: boolean; db?: Db }) => Promise<unknown>

async function refreshOne(
	channel: { id: string; hasStreams: boolean | null },
	ctx: { database: Db; nowMs: number; refresh: Refresher },
): Promise<void> {
	if (inFlight.has(channel.id)) {
		return
	}

	inFlight.add(channel.id)

	try {
		await refreshTracked(channel, ctx)
	} finally {
		inFlight.delete(channel.id)
	}
}

async function refreshTracked(
	channel: { id: string; hasStreams: boolean | null },
	ctx: { database: Db; nowMs: number; refresh: Refresher },
): Promise<void> {
	// `hasStreams === false` means the channel is known never to stream (skip the extra page +
	// streams-tab requests) — except once a day, so a channel that starts streaming after being
	// marked false isn't skipped forever. null (unknown) or true always need the check.
	const dueForStreamsProbe =
		ctx.nowMs - (lastStreamsCheckAt.get(channel.id) ?? 0) >= STREAMS_PROBE_INTERVAL_MS

	const streams = channel.hasStreams !== false || dueForStreamsProbe

	try {
		await ctx.refresh(channel.id, { streams, db: ctx.database })

		if (streams) {
			lastStreamsCheckAt.set(channel.id, ctx.nowMs)
		}

		backoff.delete(channel.id)
	} catch (error) {
		if (error instanceof Utils.ChannelError) {
			const { streak, lastChannelErrorAt } = recordChannelError(channel.id, ctx.nowMs)

			if (streak >= 2) {
				backoff.delete(channel.id)
				markChannelDeleted(channel.id, ctx.database)

				return
			}

			backOff(channel.id, ctx.nowMs, streak, lastChannelErrorAt)

			return
		}

		invariant.warn(`[jobs] refresh failed for ${channel.id}:`, error)
		backOff(channel.id, ctx.nowMs, 0, 0)
	}
}

async function warnBacklogIfDue(database: Db, nowMs: number): Promise<void> {
	// A freshly started process hasn't had a chance to work through its backlog yet — the warning
	// would just fire on every subscribed channel's normal startup catch-up.
	if (nowMs - (firstTickAt ?? nowMs) < HOUR) {
		return
	}

	if (nowMs - lastBacklogWarnAt < BACKLOG_WARN_INTERVAL_MS) {
		return
	}

	lastBacklogWarnAt = nowMs

	const stale = await dueChannelsQuery(nowMs, BACKLOG_CUTOFF_MS, -1, database)
	const backlogged = stale.filter((channel) => !backoff.has(channel.id))

	if (backlogged.length > 0) {
		invariant.warn(
			`[jobs] refresh backlog: ${backlogged.length} subscribed channel(s) not refreshed in 60 min`,
		)
	}
}

export interface RefreshChannelsOpts {
	db?: Db
	now?: () => number
	refresh?: Refresher
}

export interface RefreshChannelsResult {
	/** Channels attempted this tick (successes and failures alike). */
	count: number
}

/**
 * One tick of the DATA-2 job: pulls up to `BATCH_SIZE` due channels — padded by the current backoff
 * map size and filtered in JS, so channels waiting out a backoff delay can't crowd the head of the
 * queue — refreshes at most `CONCURRENCY` at a time, and updates backoff/deleted state per channel.
 * `db`, `now` and `refresh` are injectable for testing without touching the network or the real DB.
 */
export async function refreshChannels(
	opts: RefreshChannelsOpts = {},
): Promise<RefreshChannelsResult> {
	const database = opts.db ?? defaultDb
	const now = opts.now ?? Date.now
	const refresh = opts.refresh ?? refreshChannel
	const nowMs = now()
	firstTickAt ??= nowMs

	const candidates = await dueChannelsQuery(
		nowMs,
		REFRESH_INTERVAL_MS,
		BATCH_SIZE + backoff.size,
		database,
	)

	// Prune expired backoff entries for channels that have since been unsubscribed (or fell
	// out of the candidate window) — once nextAttemptAt passes the in-memory Map would grow
	// without bound in a long-running process.
	const candidateIds = new Set(candidates.map((c) => c.id))

	for (const [id, entry] of backoff) {
		if (!candidateIds.has(id) && entry.nextAttemptAt <= nowMs) {
			backoff.delete(id)
		}
	}

	const due = candidates
		.filter((channel) => isDue(channel.id, nowMs) && !inFlight.has(channel.id))
		.slice(0, BATCH_SIZE)

	// oxlint-disable-next-line typescript/promise-function-async
	await mapLimit(due, CONCURRENCY, (channel) => refreshOne(channel, { database, nowMs, refresh }))

	await warnBacklogIfDue(database, nowMs)

	return { count: due.length }
}

/**
 * Refreshes one channel right away when a user subscribes, so its uploads reach the feed without
 * waiting for the next job tick. Goes through the job's own path: it skips a channel that is
 * deleted, fresh (refreshed within `REFRESH_INTERVAL_MS`), backing off, or already refreshing, and
 * a failure feeds the same backoff and logging. Never rejects, so callers can fire and forget.
 * Bulk imports don't call this: their never-refreshed channels sort first in `dueChannelsQuery`,
 * so the job works through them at its normal pace instead of an inline fan-out.
 */
export async function refreshChannelNow(
	channelId: string,
	opts: RefreshChannelsOpts = {},
): Promise<void> {
	const database = opts.db ?? defaultDb
	const nowMs = (opts.now ?? Date.now)()

	try {
		const channel = database
			.select({
				id: channelsTable.id,
				hasStreams: channelsTable.hasStreams,
				refreshedAt: channelsTable.refreshedAt,
				deleted: channelsTable.deleted,
			})
			.from(channelsTable)
			.where(eq(channelsTable.id, channelId))
			.get()

		if (channel === undefined || channel.deleted || !isDue(channelId, nowMs)) {
			return
		}

		if (channel.refreshedAt && channel.refreshedAt.getTime() >= nowMs - REFRESH_INTERVAL_MS) {
			return
		}

		await refreshOne(channel, { database, nowMs, refresh: opts.refresh ?? refreshChannel })
	} catch (error) {
		invariant.warn(`[jobs] refresh on subscribe failed for ${channelId}:`, error)
	}
}

registerJob({
	name: 'refresh-channels',
	intervalMs: 2 * MINUTE,
	/*
	 * Catch up soon after a start instead of after a full interval (~2 min), since uploads made
	 * while the server was down are already overdue. A few seconds of jitter keeps dev restarts
	 * and several instances from hitting YouTube the moment they boot. The runner starts lazily on
	 * the first request in dev and the node build; unit tests never load it.
	 */
	firstDelayMs: () => FIRST_RUN_DELAY_MS + Math.random() * FIRST_RUN_DELAY_MS,
	// oxlint-disable-next-line typescript/promise-function-async
	run: tick('refresh-channels', () => refreshChannels()),
})
