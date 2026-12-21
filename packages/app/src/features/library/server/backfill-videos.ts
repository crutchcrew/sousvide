import { invariant } from '@crutchcrew/invariant'
import { and, asc, gt, isNull } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import { videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import { registerJob, tick } from '#/server/jobs/runner'
import { fillVideo, UnavailableVideoError, type VideoInfo } from '#/server/video'

/** Ids fetched per tick. 5,000 stubs finish in ~50 ticks (DATA-4 design decision). */
export const BATCH_SIZE = 100

export const CONCURRENCY = 2

const ABORT_AFTER_CONSECUTIVE_FAILURES = 3

/** Also abort a tick after this many consecutive confirmed-unavailable results, so a wave of
 *  ERROR-status responses (e.g. a YouTube outage misreporting videos as gone) can't sweep a whole
 *  batch into `unavailable` before anyone notices. */
const ABORT_AFTER_CONSECUTIVE_UNAVAILABLE = 5

/** Failed passes an id gets back to back, each on the next pass, before it waits out a retry delay.
 *  Each id is attempted at most once per pass, so "consecutive failures" and "failed passes" are the
 *  same count here. Private videos (LOGIN_REQUIRED) are the common repeat failure: they're a real
 *  failure, not `UnavailableVideoError` (see `isUnavailableInfo`'s doc comment), so without a delay
 *  they'd be refetched every pass. */
const FAILURES_BEFORE_DELAY = 3

const HOUR = 60 * 60_000

/**
 * Wait after the `FAILURES_BEFORE_DELAY`th failure, doubling with each further one up to
 * `MAX_RETRY_DELAY_MS`. Three straight failures take ~15 min when the backlog is small (one pass
 * per 5-minute tick), so a network or YouTube outage of that length gets its first retry an hour
 * later, after most outages have cleared. The daily cap keeps a permanently broken id to about one
 * fetch a day, and still recovers an id that was only failing for a while, without a restart.
 */
export const RETRY_DELAY_MS = HOUR

export const MAX_RETRY_DELAY_MS = 24 * HOUR

/**
 * Stub video ids (`videos.updatedAt IS NULL`) starting after `cursor`, oldest-id-first — covered by
 * the partial index `videos_stub` (`schema/youtube.ts`), so this never scans the full `videos`
 * table. Exported unresolved so a test can call `.toSQL()` for an `EXPLAIN QUERY PLAN` check.
 */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function stubVideosQuery(cursor: string, limit: number, database: Db) {
	return database
		.select({ id: videosTable.id })
		.from(videosTable)
		.where(and(isNull(videosTable.updatedAt), gt(videosTable.id, cursor)))
		.orderBy(asc(videosTable.id))
		.limit(limit)
}

interface FailureEntry {
	/** Consecutive failed passes; a success or a confirmed-unavailable result drops the entry. */
	failures: number
	/** Epoch ms before which the id is skipped; 0 until `FAILURES_BEFORE_DELAY` is reached. */
	retryAt: number
}

/**
 * Failure state per id, module-scoped so it survives across ticks, like refresh-channels's backoff
 * map. An app restart just forgets it, costing at most `FAILURES_BEFORE_DELAY` extra fetches for a
 * permanently broken id.
 */
const failedPasses = new Map<string, FailureEntry>()

function recordFailure(id: string, nowMs: number): void {
	const failures = (failedPasses.get(id)?.failures ?? 0) + 1
	const delayed = failures - FAILURES_BEFORE_DELAY

	const retryAt =
		delayed < 0 ? 0 : nowMs + Math.min(RETRY_DELAY_MS * 2 ** delayed, MAX_RETRY_DELAY_MS)

	failedPasses.set(id, { failures, retryAt })
}

type AttemptResult = 'ok' | 'unavailable' | 'failed' | 'skipped'

interface AttemptContext {
	database: Db
	fetchFromYoutube: ((videoId: string) => Promise<VideoInfo>) | undefined
	nowMs: number
}

async function attemptOne(id: string, ctx: AttemptContext): Promise<AttemptResult> {
	if ((failedPasses.get(id)?.retryAt ?? 0) > ctx.nowMs) {
		return 'skipped'
	}

	try {
		await fillVideo(id, { db: ctx.database, fetch: ctx.fetchFromYoutube })

		return 'ok'
	} catch (error) {
		// A confirmed-unavailable video is filled (fillVideo persists unavailable:true before
		// rethrowing) — success for backfill purposes, not a failure to back off from.
		if (error instanceof UnavailableVideoError) {
			return 'unavailable'
		}

		invariant.warn(`[jobs] backfill failed for ${id}:`, error)

		return 'failed'
	}
}

export interface BackfillVideosOpts {
	db?: Db
	/** Cursor into `videos.id` from the previous tick's result; `''` starts a fresh pass. */
	cursor?: string
	fetch?: (videoId: string) => Promise<VideoInfo>
	now?: () => number
}

export interface BackfillVideosResult {
	/** Ids attempted this tick (successes, confirmed-unavailable and real failures alike). */
	count: number
	/** Cursor to pass into the next tick. */
	cursor: string
}

/**
 * One tick of the DATA-4 job: fetches up to `BATCH_SIZE` stub ids after `opts.cursor`, `CONCURRENCY`
 * at a time, and stops early after `ABORT_AFTER_CONSECUTIVE_FAILURES` real failures or
 * `ABORT_AFTER_CONSECUTIVE_UNAVAILABLE` confirmed-unavailable results in a row — defensive cutoffs so
 * a broken network or an unavailable-reporting outage can't burn through a whole batch in one tick.
 * Every id in a chunk is already in flight together, so a chunk is always fully recorded (cursor
 * advanced to its last id, `failedPasses` updated for every failure in it) before the accumulated
 * counters are checked for abort — an abort can only stop the *next* chunk from starting, never
 * leave an already-fetched id's result uncounted or refetched next tick. It only rewinds the cursor
 * to `''` once a tick's page is the tail of the backlog. `db`, `fetch` and `now` are injectable for
 * testing without touching the network, the real DB or the clock.
 */
// oxlint-disable-next-line eslint/max-statements
export async function backfillVideos(opts: BackfillVideosOpts = {}): Promise<BackfillVideosResult> {
	const database = opts.db ?? defaultDb
	const fetchFromYoutube = opts.fetch
	const cursor = opts.cursor ?? ''
	const nowMs = (opts.now ?? Date.now)()
	const ctx: AttemptContext = { database, fetchFromYoutube, nowMs }

	const candidates = await stubVideosQuery(cursor, BATCH_SIZE, database)

	let attempted = 0
	let consecutiveFailures = 0
	let consecutiveUnavailable = 0
	let aborted = false
	let nextCursor = cursor

	for (let i = 0; i < candidates.length; i += CONCURRENCY) {
		const chunk = candidates.slice(i, i + CONCURRENCY)

		// oxlint-disable-next-line eslint/no-await-in-loop
		const results = await Promise.all(
			// oxlint-disable-next-line typescript/promise-function-async
			chunk.map((video) => attemptOne(video.id, ctx)),
		)

		// Every id in this chunk is already fetched (or skipped) by now — advance the cursor past
		// all of it before checking abort below, so an abort partway through never leaves the
		// cursor behind an id that was already fetched (it would otherwise be fetched again next
		// tick).
		// oxlint-disable-next-line typescript/no-non-null-assertion
		nextCursor = chunk.at(-1)!.id

		// Record every result in the chunk before deciding to abort — every one of them already
		// happened (they were all in flight together), so bookkeeping (failedPasses, attempted)
		// must never be skipped for an id just because a chunk-mate tripped the abort threshold.
		for (let j = 0; j < results.length; j += 1) {
			const result = results[j]
			const { id } = chunk[j]

			if (result === 'skipped') {
				continue
			}

			attempted += 1

			if (result === 'ok') {
				consecutiveFailures = 0
				consecutiveUnavailable = 0
				failedPasses.delete(id)
			} else if (result === 'unavailable') {
				consecutiveFailures = 0
				consecutiveUnavailable += 1
				failedPasses.delete(id)
			} else {
				consecutiveUnavailable = 0
				consecutiveFailures += 1
				recordFailure(id, nowMs)
			}
		}

		if (
			consecutiveFailures >= ABORT_AFTER_CONSECUTIVE_FAILURES ||
			consecutiveUnavailable >= ABORT_AFTER_CONSECUTIVE_UNAVAILABLE
		) {
			aborted = true
			break
		}
	}

	if (!aborted && candidates.length < BATCH_SIZE) {
		nextCursor = ''
	}

	return { count: attempted, cursor: nextCursor }
}

// The cursor is explicit (not module state in `backfillVideos`), so it's threaded through here.
let backfillCursor = ''

registerJob({
	name: 'backfill-videos',
	intervalMs: 5 * 60_000,
	run: tick('backfill-videos', async () => {
		const result = await backfillVideos({ cursor: backfillCursor })
		backfillCursor = result.cursor

		return result
	}),
})
