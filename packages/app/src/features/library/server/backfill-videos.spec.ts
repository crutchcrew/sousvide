// oxlint-disable eslint/max-lines

import { afterEach, describe, expect, it } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { and, eq, inArray, isNull } from 'drizzle-orm'

import { cacheSize } from '#/server/cache'
import { videosTable } from '#/server/db/schema/youtube'
import { UnavailableVideoError, type VideoInfo } from '#/server/video'
import { videoFactory, videoInfoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import {
	backfillVideos,
	BATCH_SIZE,
	MAX_RETRY_DELAY_MS,
	RETRY_DELAY_MS,
	stubVideosQuery,
} from './backfill-videos'

const { sqlite, db } = createTestDb()

let testVideos: (typeof videosTable.$inferSelect)[] = []

function pendingTestVideos() {
	return and(
		isNull(videosTable.updatedAt),
		inArray(
			videosTable.id,
			testVideos.map((video) => video.id),
		),
	)
}

const T0 = Date.UTC(2026, 0, 1)

async function failingFetch(): Promise<VideoInfo> {
	throw new Error('simulated fetch failure')
}

// A single stub is under BATCH_SIZE, so every tick is a full pass and the cursor resets to ''.
async function failPasses(passes: number, nowMs: number): Promise<void> {
	for (let pass = 0; pass < passes; pass += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop
		await backfillVideos({ db, fetch: failingFetch, now: () => nowMs })
	}
}

function healthyFetch(calls: string[]) {
	return async (id: string): Promise<VideoInfo> => {
		calls.push(id)

		return videoInfoFactory.build({ id })
	}
}

function storedTitle(id: string): string | null | undefined {
	return db
		.select({ title: videosTable.title })
		.from(videosTable)
		.where(eq(videosTable.id, id))
		.get()?.title
}

describe('backfill-videos', () => {
	// The job scans all stubs, so leave only the next test's rows eligible for backfill.
	afterEach(() => {
		if (testVideos.length > 0) {
			db.delete(videosTable)
				.where(
					inArray(
						videosTable.id,
						testVideos.map((video) => video.id),
					),
				)
				.run()
		}

		testVideos = []
	})

	// ---------------------------------------------------------------------------
	// EXPLAIN QUERY PLAN
	// ---------------------------------------------------------------------------

	describe('stubVideosQuery', () => {
		it('uses the videos_stub partial index, no full scan', () => {
			const { sql, params } = stubVideosQuery('', BATCH_SIZE, db).toSQL()

			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const rows = sqlite.query(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as {
				detail: string
			}[]

			const detail = rows.map((r) => r.detail).join('\n')
			// oxlint-disable-next-line eslint/require-unicode-regexp
			expect(detail).toMatch(/videos_stub/)
			// oxlint-disable-next-line eslint/require-unicode-regexp
			expect(detail).not.toMatch(/SCAN.*\bvideos\b(?!.*INDEX)/i)
		})
	})

	// ---------------------------------------------------------------------------
	// Uncached fill
	// ---------------------------------------------------------------------------

	describe('backfillVideos uncached fill', () => {
		it('leaves the request cache size unchanged', async () => {
			testVideos = await videoFactory.transient({ db }).createList(10)

			// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
			const fetch = async (id: string) =>
				videoInfoFactory.build({
					id,
				})

			const sizeBefore = cacheSize()
			await backfillVideos({ db, fetch })
			expect(cacheSize()).toBe(sizeBefore)
		})
	})

	// ---------------------------------------------------------------------------
	// Cursor / pass semantics
	// ---------------------------------------------------------------------------

	describe('backfillVideos cursor', () => {
		it('a failing id is not retried within the same pass', async () => {
			// More than BATCH_SIZE so the cursor doesn't reset to '' between the two ticks below.
			const total = BATCH_SIZE + 50
			testVideos = await videoFactory.transient({ db }).createList(total)

			const failingId = testVideos[5].id
			let failingCalls = 0

			// oxlint-disable-next-line eslint/func-style
			const fetch = async (id: string): Promise<VideoInfo> => {
				if (id === failingId) {
					failingCalls += 1
					throw new Error('simulated fetch failure')
				}

				return videoInfoFactory.build({
					id,
				})
			}

			// oxlint-disable-next-line eslint/no-inline-comments
			const first = await backfillVideos({ db, fetch }) // Ids 0..BATCH_SIZE-1, including failingId
			// oxlint-disable-next-line eslint/no-inline-comments
			await backfillVideos({ db, fetch, cursor: first.cursor }) // The remaining 50 ids

			expect(failingCalls).toBe(1)
		})

		it('resets the cursor once a page is smaller than BATCH_SIZE, so a full pass finishes', async () => {
			const total = BATCH_SIZE + 10
			testVideos = await videoFactory.transient({ db }).createList(total)

			// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
			const fetch = async (id: string) =>
				videoInfoFactory.build({
					id,
				})

			const first = await backfillVideos({ db, fetch })
			const second = await backfillVideos({ db, fetch, cursor: first.cursor })

			expect(first.count).toBe(BATCH_SIZE)

			expect(second).toMatchObject({ count: 10, cursor: '' })

			const remaining = db.select().from(videosTable).where(pendingTestVideos()).all()
			expect(remaining).toEqual([])
		})

		it('never fetches the same id twice when an abort lands mid-chunk', async () => {
			const total = 20
			testVideos = await videoFactory.transient({ db }).createList(total)

			const callCounts = new Map<string, number>()

			// oxlint-disable-next-line eslint/func-style
			const fetch = async (id: string): Promise<VideoInfo> => {
				callCounts.set(id, (callCounts.get(id) ?? 0) + 1)
				throw new Error('simulated fetch failure')
			}

			let cursor = ''

			for (let tick = 0; tick < 2; tick += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const result = await backfillVideos({ db, fetch, cursor })
				// oxlint-disable-next-line eslint/prefer-destructuring
				cursor = result.cursor
			}

			for (const count of callCounts.values()) {
				expect(count).toBeLessThanOrEqual(1)
			}
		})

		it('aborts a tick after 3 consecutive real failures', async () => {
			testVideos = await videoFactory.transient({ db }).createList(10)

			const called: string[] = []

			// oxlint-disable-next-line eslint/func-style
			const fetch = async (id: string): Promise<VideoInfo> => {
				called.push(id)
				throw new Error('simulated fetch failure')
			}

			const result = await backfillVideos({ db, fetch })

			// CONCURRENCY=2: chunk [0,1] fails (2 consecutive), chunk [2,3] fails too (4 consecutive) →
			// aborts after that chunk, having attempted exactly the first 4 ids.
			expect(result.count).toBe(4)
			expect(called).toEqual(testVideos.slice(0, 4).map((video) => video.id))
		})
	})

	// ---------------------------------------------------------------------------
	// Repeated failures
	// ---------------------------------------------------------------------------

	describe('backfillVideos repeated failures', () => {
		it('backs off an always-failing id instead of refetching it every pass', async () => {
			testVideos = await videoFactory.transient({ db }).createList(5)

			let fetchCalls = 0

			// oxlint-disable-next-line eslint/func-style
			const fetch = async (): Promise<VideoInfo> => {
				fetchCalls += 1
				throw new Error('simulated fetch failure')
			}

			let cursor = ''

			for (let tick = 0; tick < 30; tick += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const result = await backfillVideos({ db, fetch, cursor, now: () => T0 })
				// oxlint-disable-next-line eslint/prefer-destructuring
				cursor = result.cursor
			}

			expect(fetchCalls).toBeLessThanOrEqual(15)
		})

		it('retries an id once the delay after its third failure has passed, without a restart', async () => {
			testVideos = await videoFactory.transient({ db }).createList(1)
			const [{ id }] = testVideos

			await failPasses(3, T0)

			const calls: string[] = []
			await backfillVideos({ db, fetch: healthyFetch(calls), now: () => T0 + RETRY_DELAY_MS })

			expect(calls).toEqual([id])
			expect(storedTitle(id)).toBeString()
		})

		it('still skips the id before the delay has passed', async () => {
			testVideos = await videoFactory.transient({ db }).createList(1)
			const [{ id }] = testVideos

			await failPasses(3, T0)

			const calls: string[] = []

			const result = await backfillVideos({
				db,
				fetch: healthyFetch(calls),
				now: () => T0 + RETRY_DELAY_MS - 1,
			})

			expect(result.count).toBe(0)
			expect(calls).toEqual([])
			expect(storedTitle(id)).toBeNull()
		})

		it('doubles the delay after each further failure, up to the cap', async () => {
			testVideos = await videoFactory.transient({ db }).createList(1)

			await failPasses(3, T0)

			const attemptedAt: number[] = []

			async function failingPassAt(nowMs: number): Promise<void> {
				await backfillVideos({
					db,
					fetch: async () => {
						attemptedAt.push(nowMs)
						throw new Error('simulated fetch failure')
					},
					now: () => nowMs,
				})
			}

			const delays = [1, 2, 4, 8, 16].map((hours) => hours * RETRY_DELAY_MS)
			delays.push(MAX_RETRY_DELAY_MS, MAX_RETRY_DELAY_MS)

			const deadlines: number[] = []
			let failedAt = T0

			for (const delay of delays) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await failingPassAt(failedAt + delay - 1)
				failedAt += delay
				deadlines.push(failedAt)
				// oxlint-disable-next-line eslint/no-await-in-loop
				await failingPassAt(failedAt)
			}

			expect(attemptedAt).toEqual(deadlines)
		})

		it('counts a confirmed-unavailable retry as filled', async () => {
			testVideos = await videoFactory.transient({ db }).createList(1)
			const [{ id }] = testVideos

			await failPasses(3, T0)

			// oxlint-disable-next-line eslint/func-style
			const fetch = async (): Promise<VideoInfo> => {
				throw new UnavailableVideoError(id)
			}

			const result = await backfillVideos({ db, fetch, now: () => T0 + RETRY_DELAY_MS })

			expect(result.count).toBe(1)
			const [row] = db.select().from(videosTable).where(pendingTestVideos()).all()
			expect(row).toBeUndefined()
		})
	})

	// ---------------------------------------------------------------------------
	// Unavailable
	// ---------------------------------------------------------------------------

	describe('backfillVideos unavailable', () => {
		it('counts a confirmed-unavailable video as filled', async () => {
			testVideos = await videoFactory.transient({ db }).createList(1)
			// oxlint-disable-next-line eslint/prefer-destructuring
			const { id } = testVideos[0]

			// oxlint-disable-next-line eslint/func-style
			const fetch = async (): Promise<VideoInfo> => {
				throw new UnavailableVideoError(id)
			}

			const result = await backfillVideos({ db, fetch })

			expect(result.count).toBe(1)
			const [row] = db.select().from(videosTable).where(pendingTestVideos()).all()
			expect(row).toBeUndefined()
		})

		it('aborts a tick after N consecutive unavailable results, capping rows marked per tick', async () => {
			const total = 20
			testVideos = await videoFactory.transient({ db }).createList(total)

			// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
			const fetch = async (id: string): Promise<VideoInfo> => {
				throw new UnavailableVideoError(id)
			}

			const result = await backfillVideos({ db, fetch })

			// The abort check runs once per whole chunk (CONCURRENCY=2), not per item, so the cumulative
			// unavailable count can land one chunk past the threshold (5 -> 6) before it's checked — see
			// the "aborts after 3 consecutive real failures" test above for the same +1 with failures.
			const marked = db
				.select({ id: videosTable.id })
				.from(videosTable)
				.where(pendingTestVideos())
				.all()

			expect(total - marked.length).toBeLessThanOrEqual(6)
			expect(result.count).toBeLessThanOrEqual(6)
		})
	})

	// ---------------------------------------------------------------------------
	// Simulation: 5,000 stubs
	// ---------------------------------------------------------------------------

	describe('backfillVideos simulation', () => {
		it('backfills 5,000 stubs in at most 50 ticks', async () => {
			const total = 5000
			testVideos = await videoFactory.transient({ db }).createList(total)

			// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
			const fetch = async (id: string) =>
				videoInfoFactory.build({
					id,
				})

			let ticks = 0
			let totalAttempted = 0
			let cursor = ''
			const maxTicks = 50

			while (ticks < maxTicks) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const { count, cursor: nextCursor } = await backfillVideos({ db, fetch, cursor })
				cursor = nextCursor
				ticks += 1
				totalAttempted += count

				if (count === 0) {
					break
				}

				const stillPending = db
					.select({ id: videosTable.id })
					.from(videosTable)
					.where(pendingTestVideos())
					.limit(1)
					.all()

				if (stillPending.length === 0) {
					break
				}
			}

			invariant.log(`[backfill-videos sim] ${totalAttempted} videos backfilled in ${ticks} ticks`)
			expect(totalAttempted).toBe(total)
			expect(ticks).toBeLessThanOrEqual(maxTicks)

			const stillStub = db.select().from(videosTable).where(pendingTestVideos()).all()
			expect(stillStub).toEqual([])
		})
	})
})
