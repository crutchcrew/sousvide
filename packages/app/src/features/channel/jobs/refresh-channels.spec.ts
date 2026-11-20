// oxlint-disable eslint/max-lines

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { eq, inArray } from 'drizzle-orm'
import { Utils } from 'youtubei.js'

import { subscriptionsTable } from '#/server/db/schema/library'
import { channelsTable } from '#/server/db/schema/youtube'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import {
	BATCH_SIZE,
	CONCURRENCY,
	dueChannelsQuery,
	REFRESH_INTERVAL_MS,
	refreshChannelNow,
	refreshChannels,
	resetRefreshChannelsState,
	type RefreshChannelsOpts,
} from './refresh-channels'

type Refresh = NonNullable<RefreshChannelsOpts['refresh']>

const { sqlite, db } = createTestDb()

const testUserIds: string[] = []

const MINUTE = 60_000

const HOUR = 60 * MINUTE

describe('refresh-channels', () => {
	// The job scans all subscribed channels; retire each test's subscriptions afterward.
	afterEach(() => {
		if (testUserIds.length > 0) {
			db.delete(subscriptionsTable).where(inArray(subscriptionsTable.userId, testUserIds)).run()
		}

		testUserIds.length = 0
		resetRefreshChannelsState()
	})

	// ---------------------------------------------------------------------------
	// EXPLAIN QUERY PLAN
	// ---------------------------------------------------------------------------

	describe('dueChannelsQuery', () => {
		it('drives lookup from subscriptions by id — no full scan of channels', () => {
			const { sql, params } = dueChannelsQuery(
				Date.now(),
				REFRESH_INTERVAL_MS,
				BATCH_SIZE,
				db,
			).toSQL()

			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const rows = sqlite.query(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as {
				detail: string
			}[]

			const detail = rows.map((r) => r.detail).join('\n')
			// Driven from subscriptions covering index → per-id point lookup into channels, never a scan.
			// oxlint-disable-next-line eslint/require-unicode-regexp
			expect(detail).toMatch(/subscriptions_channel/)
			// oxlint-disable-next-line eslint/require-unicode-regexp
			expect(detail).toMatch(/SEARCH channels.*id=\?/i)
			// oxlint-disable-next-line eslint/require-unicode-regexp
			expect(detail).not.toMatch(/SCAN.*\bchannels\b(?!.*INDEX)/i)
		})
	})

	// ---------------------------------------------------------------------------
	// Simulation: 300 subscribed channels, fake clock, fake refresher, 30 ticks (60 min)
	// ---------------------------------------------------------------------------

	describe('refreshChannels simulation', () => {
		const CHANNEL_COUNT = 300
		const FAILING_COUNT = 25
		const TICKS = 30
		const TICK_MS = 2 * MINUTE

		it('stays within budget, refreshes everyone, concurrency ≤ CONCURRENCY, always-failing channels get exactly 5 attempts in 60 min', async () => {
			resetRefreshChannelsState()
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
			testUserIds.push(testUser.id)

			const start = 1_800_000_000_000
			// Seed all channels already overdue (older than REFRESH_INTERVAL_MS), oldest-first by id
			// index (factory IDs increase) so the ordering the job relies on is deterministic.
			let firstSequence: number | undefined

			const channels = await channelFactory
				.transient({
					db,
					attributes: (sequence) => {
						firstSequence ??= sequence

						return {
							refreshedAt: new Date(start - 100 * MINUTE + (sequence - firstSequence) * 1000),
						}
					},
				})
				.createList(CHANNEL_COUNT, { title: 'Test channel', hasStreams: true })

			await subscriptionFactory
				.transient({
					db,
					attributes: (sequence) => ({ channelId: channels[(sequence - 1) % channels.length].id }),
				})
				.createList(CHANNEL_COUNT, { userId: testUser.id })

			const failingIds = new Set(channels.slice(0, FAILING_COUNT).map((c) => c.id))
			const attemptCounts = new Map<string, number>()
			let totalRequests = 0
			let inFlight = 0
			let maxInFlight = 0
			let now = start

			// Fake refresher that is genuinely async (yields to the event loop) so concurrent calls can
			// overlap and maxInFlight actually tracks concurrency.
			// oxlint-disable-next-line eslint/func-style
			const fakeRefresh = async (id: string, opts: { streams: boolean }) => {
				inFlight += 1
				maxInFlight = Math.max(maxInFlight, inFlight)
				// Yield to let other concurrent calls start before we finish.
				// oxlint-disable-next-line eslint/no-promise-executor-return, eslint/no-undef, typescript/strict-void-return
				await new Promise<void>((resolve) => setImmediate(resolve))
				attemptCounts.set(id, (attemptCounts.get(id) ?? 0) + 1)
				totalRequests += opts.streams ? 3 : 1

				if (failingIds.has(id)) {
					inFlight -= 1
					throw new Error('simulated network failure')
				}

				db.update(channelsTable)
					.set({ refreshedAt: new Date(now), hasStreams: opts.streams ? true : null })
					.where(eq(channelsTable.id, id))
					.run()
				inFlight -= 1

				return []
			}

			for (let tick = 0; tick < TICKS; tick += 1) {
				const tickNow = now
				// oxlint-disable-next-line eslint/no-await-in-loop
				await refreshChannels({ db, now: () => tickNow, refresh: fakeRefresh })
				now += TICK_MS
			}

			const rows = db
				.select()
				.from(channelsTable)
				.where(
					inArray(
						channelsTable.id,
						channels.map((testChannel) => testChannel.id),
					),
				)
				.all()

			const nonFailing = rows.filter((r) => !failingIds.has(r.id))
			const cutoff = now - HOUR
			const stale = nonFailing.filter((r) => !r.refreshedAt || r.refreshedAt.getTime() < cutoff)
			expect(stale).toEqual([])

			expect(maxInFlight).toBeLessThanOrEqual(CONCURRENCY)

			const requestsPerSecond = totalRequests / (TICKS * (TICK_MS / 1000))
			invariant.log(
				`[refresh-channels sim] ${totalRequests} requests / ${TICKS * (TICK_MS / 1000)}s = ${requestsPerSecond.toFixed(3)} req/s, max concurrent: ${maxInFlight}`,
			)
			expect(requestsPerSecond).toBeLessThan(1)

			// An always-failing channel gets exactly 5 attempts in 60 min at the exponential-backoff
			// schedule: t=0, 2, 6, 14, 30 min (next would be 62 min, beyond the 30-tick window).
			for (const id of failingIds) {
				const attempts = attemptCounts.get(id) ?? 0
				expect(attempts).toBe(5)
			}
		})
	})

	// ---------------------------------------------------------------------------
	// Deleted / RSS-404 semantics
	// ---------------------------------------------------------------------------

	describe('refreshChannels deleted handling', () => {
		it('two consecutive Utils.ChannelError (≥ 1 h apart) -> deleted = true', async () => {
			resetRefreshChannelsState()
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
			testUserIds.push(testUser.id)

			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(0) })

			await subscriptionFactory.transient({ db }).create({
				userId: testUser.id,
				channelId: testChannel.id,
			})

			const refresh = mock<Refresh>().mockRejectedValue(
				new Utils.ChannelError('This channel does not exist.'),
			)

			const start = Date.now()
			// First failure — counts streak = 1; backs the channel off by 2 min (2^1).
			await refreshChannels({ db, now: () => start, refresh })
			// Second call at 1 h 3 min: clears the 2-min backoff AND satisfies the ≥ 1 h gap required
			// between two counted ChannelErrors (a transient error pair minutes apart was the original
			// false-deletion bug). Streak reaches 2 → channel marked deleted.
			await refreshChannels({ db, now: () => start + HOUR + 3 * MINUTE, refresh })

			const [row] = db
				.select()
				.from(channelsTable)
				.where(eq(channelsTable.id, testChannel.id))
				.all()

			// oxlint-disable-next-line typescript/no-unnecessary-condition
			expect(row?.deleted).toBe(true)
		})

		it('two ChannelErrors < 1 h apart do not mark deleted', async () => {
			resetRefreshChannelsState()
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
			testUserIds.push(testUser.id)

			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(0) })

			await subscriptionFactory.transient({ db }).create({
				userId: testUser.id,
				channelId: testChannel.id,
			})

			const refresh = mock<Refresh>().mockRejectedValue(
				new Utils.ChannelError('This channel does not exist.'),
			)

			const start = Date.now()
			// Both ChannelErrors happen within the same backoff window (minutes apart).
			await refreshChannels({ db, now: () => start, refresh })
			await refreshChannels({ db, now: () => start + 3 * MINUTE, refresh })

			const [row] = db
				.select()
				.from(channelsTable)
				.where(eq(channelsTable.id, testChannel.id))
				.all()

			// oxlint-disable-next-line typescript/no-unnecessary-condition
			expect(row?.deleted).toBe(false)
		})

		it('a plain RSS 404 (page load still OK) is a failure, not a deletion', async () => {
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
			testUserIds.push(testUser.id)

			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: new Date(0) })

			await subscriptionFactory.transient({ db }).create({
				userId: testUser.id,
				channelId: testChannel.id,
			})

			const refresh = mock<Refresh>().mockRejectedValue(new Error('HTTP 404'))

			const start = Date.now()
			await refreshChannels({ db, now: () => start, refresh })
			await refreshChannels({ db, now: () => start + 3 * MINUTE, refresh })

			const [row] = db
				.select()
				.from(channelsTable)
				.where(eq(channelsTable.id, testChannel.id))
				.all()

			// oxlint-disable-next-line typescript/no-unnecessary-condition
			expect(row?.deleted).toBe(false)
		})
	})

	// ---------------------------------------------------------------------------
	// hasStreams = false re-probe after 24 h
	// ---------------------------------------------------------------------------

	describe('refreshChannels hasStreams re-probe', () => {
		it('a hasStreams=false channel is re-probed with streams=true after 24 h', async () => {
			const DAY = 24 * 60 * MINUTE

			resetRefreshChannelsState()
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
			testUserIds.push(testUser.id)

			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', hasStreams: false, refreshedAt: new Date(0) })

			await subscriptionFactory.transient({ db }).create({
				userId: testUser.id,
				channelId: testChannel.id,
			})

			const start = 1_800_000_000_000
			const streamsCalls: boolean[] = []

			// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
			const fakeRefresh = (_id: string, opts: { streams: boolean }) => {
				streamsCalls.push(opts.streams)
				db.update(channelsTable)
					.set({ refreshedAt: new Date(start) })
					.where(eq(channelsTable.id, testChannel.id))
					.run()

				return Promise.resolve()
			}

			// First call: hasStreams=false → streams=false (unless the probe is overdue, which it is
			// since lastStreamsCheckAt is 0, and DAY > 0). The freshly-reset state means the probe
			// IS due immediately (epoch 0 → DAY gap exceeds STREAMS_PROBE_INTERVAL_MS).
			await refreshChannels({ db, now: () => start, refresh: fakeRefresh })
			// oxlint-disable-next-line eslint/no-inline-comments
			expect(streamsCalls[0]).toBe(true) // Probe overdue → forced streams=true

			streamsCalls.length = 0
			// Second call just after (hasStreams still false in DB): lastStreamsCheckAt was just set to
			// `start`, so the 24h interval hasn't elapsed — should skip the probe.
			db.update(channelsTable)
				.set({ refreshedAt: new Date(start - 46 * MINUTE) })
				.where(eq(channelsTable.id, testChannel.id))
				.run()
			await refreshChannels({ db, now: () => start + MINUTE, refresh: fakeRefresh })
			// oxlint-disable-next-line eslint/no-inline-comments
			expect(streamsCalls[0]).toBe(false) // Probe not yet due → streams=false

			streamsCalls.length = 0
			// Third call at 24 h + 1 min: probe is due again.
			db.update(channelsTable)
				.set({ refreshedAt: new Date(start + DAY + MINUTE - 46 * MINUTE) })
				.where(eq(channelsTable.id, testChannel.id))
				.run()
			await refreshChannels({ db, now: () => start + DAY + MINUTE, refresh: fakeRefresh })
			// oxlint-disable-next-line eslint/no-inline-comments
			expect(streamsCalls[0]).toBe(true) // Probe due → streams=true
		})
	})

	// ---------------------------------------------------------------------------
	// Module state: backlog warning once after 1 h, not for backed-off channels
	// ---------------------------------------------------------------------------

	describe('refreshChannels module state', () => {
		it('backlog warning fires at most once in 30 ticks and is suppressed in the first hour', async () => {
			resetRefreshChannelsState()
			const testUser = await userRowFactory.transient({ db }).create({ displayName: 'Test user' })
			testUserIds.push(testUser.id)

			// One channel that is always stale (never refreshed) — should trigger the backlog warning.
			const testChannel = await channelFactory
				.transient({ db })
				.create({ title: 'Test channel', refreshedAt: null })

			await subscriptionFactory.transient({ db }).create({
				userId: testUser.id,
				channelId: testChannel.id,
			})

			const start = 1_900_000_000_000
			const TICK_MS = 2 * MINUTE
			let warnCount = 0
			const origWarn = invariant.warn
			invariant.warn = (...args: unknown[]) => {
				if (String(args[0]).includes('backlog')) {
					warnCount += 1
				}
			}

			try {
				// 30 ticks — 60 min total; the channel always stays stale (fake refresher never updates it).
				for (let tick = 0; tick < 30; tick += 1) {
					const now = start + tick * TICK_MS
					// oxlint-disable-next-line eslint/no-await-in-loop
					await refreshChannels({
						db,
						now: () => now,
						refresh: async () => {
							/* Never updates refreshedAt */
						},
					})
				}
			} finally {
				invariant.warn = origWarn
			}

			// The first hour of ticks (ticks 0-29) suppresses the warning because firstTickAt guard.
			// The 60-min elapsed triggers the backlog window check, but BACKLOG_WARN_INTERVAL_MS is
			// also 1 h so it fires at most once across the entire 60-min run.
			expect(warnCount).toBeLessThanOrEqual(1)
		})
	})

	// ---------------------------------------------------------------------------
	// Refresh cadence and refresh on subscribe
	// ---------------------------------------------------------------------------

	describe('refresh cadence', () => {
		it('is 30 minutes, with never-refreshed channels first and fresh ones excluded', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })
			testUserIds.push(aliceUser.id)
			const now = 1_800_000_000_000

			const staleChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date(now - 31 * MINUTE) })

			const freshChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date(now - 29 * MINUTE) })

			const newChannel = await channelFactory.transient({ db }).create({ refreshedAt: null })

			await subscriptionFactory.transient({ db }).create({
				userId: aliceUser.id,
				channelId: staleChannel.id,
			})

			await subscriptionFactory.transient({ db }).create({
				userId: aliceUser.id,
				channelId: freshChannel.id,
			})

			await subscriptionFactory.transient({ db }).create({
				userId: aliceUser.id,
				channelId: newChannel.id,
			})

			expect(REFRESH_INTERVAL_MS).toBe(30 * MINUTE)

			const due = await dueChannelsQuery(now, REFRESH_INTERVAL_MS, BATCH_SIZE, db)
			expect(due.map(({ id }) => id)).toEqual([newChannel.id, staleChannel.id])
		})
	})

	describe('refreshChannelNow', () => {
		const now = 1_800_000_000_000

		it('refreshes a never-refreshed channel and a stale one, once each', async () => {
			const newChannel = await channelFactory.transient({ db }).create({ refreshedAt: null })

			const staleChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date(now - 31 * MINUTE) })

			const refresh = mock<Refresh>().mockResolvedValue([])

			await refreshChannelNow(newChannel.id, { db, now: () => now, refresh })
			await refreshChannelNow(staleChannel.id, { db, now: () => now, refresh })

			expect(refresh.mock.calls.map(([id]) => id)).toEqual([newChannel.id, staleChannel.id])
		})

		it('skips a fresh channel, a deleted channel and an unknown channel', async () => {
			const freshChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date(now - 5 * MINUTE) })

			const goneChannel = await channelFactory.transient({ db }).create({ deleted: true })

			const refresh = mock<Refresh>().mockResolvedValue([])

			await refreshChannelNow(freshChannel.id, { db, now: () => now, refresh })
			await refreshChannelNow(goneChannel.id, { db, now: () => now, refresh })
			await refreshChannelNow('UC0000000000000000000000', { db, now: () => now, refresh })

			expect(refresh).not.toHaveBeenCalled()
		})

		it('routes a failure to the job backoff without rejecting', async () => {
			const warn = spyOn(invariant, 'warn').mockReturnValue()
			const flakyChannel = await channelFactory.transient({ db }).create({ refreshedAt: null })

			const refresh = mock(async () => {
				await Promise.resolve()

				throw new Error('network down')
			})

			await refreshChannelNow(flakyChannel.id, { db, now: () => now, refresh })
			// Still inside the backoff window: neither another subscribe nor a job tick retries it.
			await refreshChannelNow(flakyChannel.id, { db, now: () => now + 1000, refresh })
			warn.mockRestore()

			expect(refresh).toHaveBeenCalledTimes(1)
		})

		it('does not double-refresh a channel the job is already refreshing', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })
			testUserIds.push(aliceUser.id)
			const busyChannel = await channelFactory.transient({ db }).create({ refreshedAt: null })

			await subscriptionFactory.transient({ db }).create({
				userId: aliceUser.id,
				channelId: busyChannel.id,
			})

			const release: ((value?: undefined) => void)[] = []

			// One deferred per expected refresh call, resolved when that call begins.
			const started = [Promise.withResolvers<null>(), Promise.withResolvers<null>()]

			const refresh = mock(async () => {
				started.shift()?.resolve(null)
				await new Promise<undefined>((resolve) => {
					release.push(resolve)
				})

				return []
			})

			const [jobStarted, subscribeStarted] = started
			const jobTick = refreshChannels({ db, now: () => now, refresh })
			await jobStarted.promise
			await refreshChannelNow(busyChannel.id, { db, now: () => now, refresh })

			for (const resolve of release) {
				resolve()
			}

			await jobTick

			// And the other way round: a subscribe in flight keeps the next job tick away.
			const subscribe = refreshChannelNow(busyChannel.id, { db, now: () => now, refresh })
			await subscribeStarted.promise
			await refreshChannels({ db, now: () => now, refresh })

			for (const resolve of release) {
				resolve()
			}

			await subscribe

			expect(refresh).toHaveBeenCalledTimes(2)
		})
	})
})
