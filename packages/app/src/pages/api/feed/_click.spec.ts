import { describe, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'
import { eq, sql } from 'drizzle-orm'

import { db } from '#/server/db'
import { feedEventsTable, feedMetricsDailyTable } from '#/server/db/schema/feed'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { POST } from './click'

const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

/** No `Origin` header: what a bearer request looks like once the middleware has exempted it. */
function send(handler: APIRoute, videoId: string, user = aliceUser): Promise<Response> | Response {
	const request = new Request('http://localhost/api/feed/click', {
		method: 'POST',
		body: JSON.stringify({ videoId }),
	})

	return handler(apiContextStub(request, { locals: { user } }))
}

/** A user whose home feed showed `videoId` an hour ago, with watch history on or off since. */
async function shownTo(watchHistory: boolean, videoId: string): Promise<typeof aliceUser> {
	const userId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

	const user = await userRowFactory.transient({ db }).create({
		id: userId,
		username: `viewer-${userId}`,
		preferences: { ...DEFAULT_PREFERENCES, captions: [], watchHistory },
	})

	db.insert(feedEventsTable)
		.values({
			userId,
			videoId,
			channelId: 'UCfeedclick',
			source: 'recommendation',
			position: 0,
			shownAt: new Date(Date.now() - 3_600_000),
		})
		.run()

	return user
}

/** The user's feed rows marked opened. */
function clicksOf(userId: string): number {
	return (
		db
			.select({ clicked: sql<number>`count(${feedEventsTable.clickedAt})`.mapWith(Number) })
			.from(feedEventsTable)
			.where(eq(feedEventsTable.userId, userId))
			.get()?.clicked ?? 0
	)
}

/** Clicks in the instance-wide daily totals, across every day. */
function dailyClicks(): number {
	return (
		db
			.select({
				clicks: sql<number>`coalesce(sum(${feedMetricsDailyTable.clicks}), 0)`.mapWith(Number),
			})
			.from(feedMetricsDailyTable)
			.get()?.clicks ?? 0
	)
}

describe('POST /api/feed/click', () => {
	describeAuthz([{ method: 'POST', path: '/api/feed/click', handler: POST }])

	it('records the click of a request without Origin, and answers 204', async () => {
		const response = await send(POST, 'dQw4w9WgXcQ')

		expect({ status: response.status, body: await response.text() }).toEqual({
			status: 204,
			body: '',
		})
	})

	it('marks the shown video opened and counts the click, with watch history on', async () => {
		const viewer = await shownTo(true, 'clickOnVidA')
		const before = dailyClicks()

		const response = await send(POST, 'clickOnVidA', viewer)

		expect([response.status, clicksOf(viewer.id), dailyClicks() - before]).toEqual([204, 1, 1])
	})

	it('saves nothing, not even in the daily totals, with watch history off', async () => {
		const viewer = await shownTo(false, 'clickOffVdA')
		const before = dailyClicks()

		const response = await send(POST, 'clickOffVdA', viewer)

		expect([response.status, clicksOf(viewer.id), dailyClicks() - before]).toEqual([204, 0, 0])
	})

	it('returns 400 INVALID_VIDEO_ID for an invalid video id', async () => {
		const response = await send(POST, 'x')

		expect({ status: response.status, body: await response.json() }).toMatchObject({
			status: 400,
			body: { error: { code: 'INVALID_VIDEO_ID' } },
		})
	})
})
