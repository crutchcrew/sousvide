import { beforeEach, describe, expect, it, mock, setSystemTime } from 'bun:test'

import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { channelFactory } from '#tests/factories/channel'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { clearAislistCache } from './aislist'
import {
	aislistReportState,
	reportToAislist,
	resumeAislistReports,
	settleAislistReports,
} from './aislist-reports'
import { aislistChannelsTable, aislistReportsTable } from './db/schema/aislist'
import { feedFeedbackTable } from './db/schema/feed'
import { usersTable } from './db/schema/users'
import { channelsTable } from './db/schema/youtube'

const { db } = createTestDb()

const url = 'https://aislist.example'

const videoId = 'aireport001'

function answering(status: number) {
	return mock(
		async (_url: string, _init: RequestInit) =>
			new Response(await Promise.resolve(null), { status }),
	)
}

async function setup(handle: string | null = 'slop') {
	const user = await userRowFactory.transient({ db }).create()

	const channel = await channelFactory.transient({ db }).create({ handle, refreshedAt: new Date() })

	return { user, channel, report: { userId: user.id, channelId: channel.id, videoId } }
}

function reported(): string[] {
	return db
		.select()
		.from(aislistReportsTable)
		.all()
		.map((row) => row.channelId)
}

describe('aislist-reports', () => {
	beforeEach(() => {
		db.delete(usersTable).run()
		db.delete(channelsTable).run()
		db.delete(aislistChannelsTable).run()
		clearAislistCache()
		resumeAislistReports()
	})

	it('sends the handle, a plain watch link and the app name, and remembers the report', async () => {
		const { channel, report } = await setup()
		const fetch = answering(200)

		expect(aislistReportState(channel.id, { db, url })).toBe('open')
		expect(await reportToAislist(report, { db, url, fetch })).toBeNull()

		const [[sentTo, init]] = fetch.mock.calls
		expect(sentTo).toBe(url)
		expect(await new Response(init.body).json()).toEqual({
			channel_handle: '@slop',
			video_url: `https://www.youtube.com/watch?v=${videoId}`,
			username: 'sousvide',
		})
		expect(aislistReportState(channel.id, { db, url })).toBe('reported')
	})

	it('sends one channel once, whether reported again or twice at the same time', async () => {
		const { report } = await setup()
		const fetch = answering(200)

		await Promise.all([
			reportToAislist(report, { db, url, fetch }),
			reportToAislist(report, { db, url, fetch }),
		])
		await reportToAislist(report, { db, url, fetch })

		expect(fetch).toHaveBeenCalledTimes(1)
	})

	it('counts a channel someone else reported as reported', async () => {
		const { report } = await setup()

		expect(await reportToAislist(report, { db, url, fetch: answering(409) })).toBeNull()
		expect(reported()).toEqual([report.channelId])
	})

	it('refuses a listed channel, one without a handle, and everything while reporting is off', async () => {
		const fetch = answering(200)
		const listed = await setup()
		const nameless = await setup(null)

		await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.channel.id })

		expect(aislistReportState(listed.channel.id, { db, url })).toBe('listed')
		expect(aislistReportState(listed.channel.id, { db, url: null })).toBeNull()

		const refusals = await Promise.allSettled([
			reportToAislist(listed.report, { db, url, fetch }),
			reportToAislist(nameless.report, { db, url, fetch }),
			reportToAislist(nameless.report, { db, url: null, fetch }),
		])

		expect(refusals).toMatchObject([
			{ reason: { status: 409 } },
			{ reason: { status: 422 } },
			{ reason: { status: 404 } },
		])
		expect(fetch).not.toHaveBeenCalled()
	})

	it.each([
		[429, 3600],
		[403, 86_400],
	])('pauses every report after a %i', async (status, retryAfter) => {
		const { report } = await setup()
		const other = await setup()
		const fetch = answering(200)

		expect(await reportToAislist(report, { db, url, fetch: answering(status) })).toEqual({
			retryAfter,
		})
		expect(await reportToAislist(other.report, { db, url, fetch })).not.toBeNull()
		expect(fetch).not.toHaveBeenCalled()
		expect(reported()).toEqual([])

		setSystemTime(new Date(Date.now() + retryAfter * 1000 + 1))

		try {
			expect(await reportToAislist(other.report, { db, url, fetch })).toBeNull()
		} finally {
			setSystemTime()
		}
	})

	it("keeps a ban's pause when a report already on its way is rate limited", async () => {
		const banned = await setup()
		const limited = await setup()
		const late = Promise.withResolvers<Response>()

		const inFlight = reportToAislist(limited.report, { db, url, fetch: async () => late.promise })

		await reportToAislist(banned.report, { db, url, fetch: answering(403) })
		late.resolve(new Response(null, { status: 429 }))

		expect(await inFlight).toEqual({ retryAfter: 86_400 })
	})

	it('can be tried again after AiSList failed or was out of reach', async () => {
		const { report } = await setup()

		const failures = await Promise.allSettled([
			reportToAislist(report, { db, url, fetch: answering(500) }),
		])

		const unreachable = await Promise.allSettled([
			reportToAislist(report, {
				db,
				url,
				fetch: async () => {
					throw new Error('unreachable')
				},
			}),
		])

		expect([...failures, ...unreachable]).toMatchObject([
			{ reason: { status: 502, code: 'AISLIST_REFUSED' } },
			{ reason: { status: 502, code: 'AISLIST_UNREACHABLE' } },
		])
		expect(reported()).toEqual([])
		expect(await reportToAislist(report, { db, url, fetch: answering(200) })).toBeNull()
	})

	it('settles the reports whose channel got listed, with their marks, and keeps the others', async () => {
		const listed = await setup()
		const waiting = await setup()

		for (const { report } of [listed, waiting]) {
			db.insert(aislistReportsTable)
				.values({ userId: report.userId, channelId: report.channelId })
				.run()
			db.insert(feedFeedbackTable)
				.values({ userId: report.userId, kind: 'channel', targetId: report.channelId })
				.run()
		}

		await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.channel.id })

		expect(settleAislistReports(db)).toBe(1)
		expect(reported()).toEqual([waiting.channel.id])
		expect(
			db
				.select()
				.from(feedFeedbackTable)
				.all()
				.map((row) => row.targetId),
		).toEqual([waiting.channel.id])
	})
})
