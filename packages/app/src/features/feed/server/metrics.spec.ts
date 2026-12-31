import { spawn } from 'bun'
import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it, setSystemTime, vi } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { feedEventsTable, feedMetricsDailyTable } from '#/server/db/schema/feed'
import { feedCardFactory } from '#tests/factories/feed-card'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { recommendationShare, scheduleImpressions } from './metrics'
import { recentlyShown } from './recently-shown'

const { db } = createTestDb()

const NOW = Date.UTC(2026, 5, 1, 23, 59, 59, 990)

describe('metrics', () => {
	afterEach(() => {
		vi.useRealTimers()
		setSystemTime()
	})

	it('writes impressions after 50 ms with the render time and day, ready for the next load', async () => {
		const user = await userRowFactory.transient({ db }).create()
		const video = feedCardFactory.build()
		vi.useFakeTimers()
		setSystemTime(NOW)

		scheduleImpressions(user, [{ video, source: 'subscription' }], db)
		vi.advanceTimersByTime(49)
		expect(db.select().from(feedEventsTable).all()).toEqual([])
		vi.advanceTimersByTime(1)

		expect(db.select().from(feedEventsTable).all()).toMatchObject([
			{ userId: user.id, videoId: video.id, shownAt: new Date(NOW) },
		])
		expect(db.select().from(feedMetricsDailyTable).all()).toMatchObject([
			{ day: Math.floor(NOW / 86_400_000), impressions: 1 },
		])
		expect(recentlyShown(user, db)).toEqual(new Map([[video.id, NOW]]))
	})

	it('flushes pending impressions at shutdown before the database closes, with timers still frozen', async () => {
		const directory = mkdtempSync(join(tmpdir(), 'sousvide-impressions-'))
		const databasePath = join(directory, 'test.db')

		try {
			const child = spawn(
				[
					execPath,
					'--eval',
					`
					import { vi, setSystemTime } from 'bun:test'
					import process from 'node:process'
					import { db } from './src/server/db'
					import { scheduleImpressions } from './src/features/feed/server/metrics'
					import { userRowFactory } from './tests/factories/user'
					import { feedCardFactory } from './tests/factories/feed-card'
					const user = await userRowFactory.transient({ db }).create()
					vi.useFakeTimers()
					setSystemTime(${NOW})
					scheduleImpressions(user, [{ video: feedCardFactory.build(), source: 'subscription' }])
					process.emit('SIGTERM')
					`,
				],
				{
					cwd: new URL('../../../../', import.meta.url).pathname,
					env: {
						SOUSVIDE_AUTH_SECRETS: 'test-only-auth-secret-0123456789abcdef',
						SOUSVIDE_DEARROW_URL: '',
						SOUSVIDE_DATABASE_PATH: databasePath,
						SOUSVIDE_YOUTUBE_PROXY: 'http://127.0.0.1:9',
					},
					stdout: 'pipe',
					stderr: 'pipe',
				},
			)

			const [exitCode, stderr] = await Promise.all([
				child.exited,
				new Response(child.stderr).text(),
			])

			expect(stderr).toBe('')
			expect(exitCode).toBe(0)

			using sqlite = new Database(databasePath, { readonly: true })
			expect(sqlite.query('select shownAt from feed_events').all()).toEqual([{ shownAt: NOW }])
		} finally {
			rmSync(directory, { recursive: true, force: true })
		}
	})

	describe('recommendationShare', () => {
		it.each([
			['without clicks', [108, 0, 72, 0], 0.4],
			['after one early click', [108, 1, 72, 0], 0.4],
			['when both are opened as often', [600, 30, 400, 20], 0.4],
			['when only recommendations are opened', [600, 0, 400, 40], 0.6],
			['when only subscriptions are opened', [600, 40, 400, 0], 0.2],
		])('%s', (_, [subImpressions, subClicks, recImpressions, recClicks], share) => {
			expect(
				recommendationShare({ subImpressions, subClicks, recImpressions, recClicks }),
			).toBeCloseTo(share, 10)
		})
	})
})
