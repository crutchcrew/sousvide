import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { drizzle } from 'drizzle-orm/bun-sqlite'

import { feedEventsTable } from '#/server/db/schema/feed'
import { acquireLease, type Job, jobStats, releaseLease, runJob } from '#/server/jobs/runner'
import { render } from '#/server/metrics'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { pruneFeedEvents } from './prune'

const DAY = 24 * 60 * 60_000

/** The value of `sousvide_<name>{job="feed-events-prune"}` in the real `/metrics` output. */
function metric(name: string): number | undefined {
	const prefix = `sousvide_${name}{job="feed-events-prune"} `

	const line = render()
		.split('\n')
		.find((candidate) => candidate.startsWith(prefix))

	return line === undefined ? undefined : Number(line.slice(prefix.length))
}

describe('feed-events-prune', () => {
	beforeAll(() => {
		// `runJob` skips a run while another process holds the runner's lease, which would only show up
		// as a missing metric. Take it up front so that case fails here, saying why.
		if (!acquireLease('jobs', globalThis.sousvideJobOwner ?? '', 60_000)) {
			throw new Error(
				'Another process holds the job runner lease in sousvide.db; rerun when it is done',
			)
		}
	})

	afterAll(() => {
		// `runJob` takes the runner's lease in the shared test database; leave it free for the next run.
		releaseLease('jobs', globalThis.sousvideJobOwner ?? '')
	})

	it('deletes events older than 30 days and counts a failed run as failed', async () => {
		const broken = new Database(':memory:')
		broken.close()
		const { db } = createTestDb()
		let database = drizzle({ client: broken })
		const now = Date.now()
		const user = await userRowFactory.transient({ db }).create()

		const event = {
			userId: user.id,
			videoId: 'dQw4w9WgXcQ',
			channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
			source: 'subscription',
			position: 0,
		} as const

		db.insert(feedEventsTable)
			.values([
				{ ...event, shownAt: new Date(now - 31 * DAY) },
				{ ...event, shownAt: new Date(now - DAY) },
			])
			.run()

		const job: Job = {
			name: 'feed-events-prune',
			intervalMs: DAY,
			run: async () => {
				pruneFeedEvents(database, now)
			},
		}

		await runJob(job)

		expect(metric('job_failures_total')).toBe(1)
		expect(metric('job_consecutive_failures')).toBe(1)
		expect(jobStats()['feed-events-prune'].lastError).toStartWith(
			'Failed query: delete from "feed_events"',
		)

		database = db
		await runJob(job)

		const kept = db.select({ shownAt: feedEventsTable.shownAt }).from(feedEventsTable).all()
		expect(kept).toEqual([{ shownAt: new Date(now - DAY) }])
		expect(metric('job_runs_total')).toBe(2)
		expect(metric('job_failures_total')).toBe(1)
		expect(metric('job_consecutive_failures')).toBe(0)
	})
})
