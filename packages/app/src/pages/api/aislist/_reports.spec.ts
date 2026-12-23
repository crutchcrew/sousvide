import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { type } from 'arktype'

import * as reports from '#/server/aislist-reports'
import * as channels from '#/server/channel'
import { db } from '#/server/db'
import { listBlockedChannels } from '#/server/hidden'
import { HttpError } from '#/server/http-error'
import * as videos from '#/server/video'
import { userRowFactory } from '#tests/factories/user'
import { uploadFactory, videoInfoFactory } from '#tests/factories/video'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { POST } from './reports'

const errorBody = type({ error: { code: 'string' } })

const channelId = 'UCreportroute00000000000'

const videoId = 'reportrte0A'

interface ReportBody {
	videoId?: string
	channelId?: string
	exclude?: boolean
}

/* A user per call, as each has five reports before the limit. */
async function report(body: ReportBody) {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	const user = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

	const request = new Request('https://video.example/api/aislist/reports', {
		method: 'POST',
		body: JSON.stringify(body),
	})

	// oxlint-disable-next-line eslint/new-cap -- Astro names route handlers after the HTTP method.
	const response = await POST(apiContextStub(request, { locals: { user } }))

	return { response, userId: id }
}

describe('POST /api/aislist/reports', () => {
	const send = spyOn(reports, 'reportToAislist')
	const uploads = spyOn(channels, 'getChannelUploads')
	const video = spyOn(videos, 'getVideoInfo')
	const gate = spyOn(reports, 'requireAislistReporting')

	beforeEach(() => {
		gate.mockReturnValue()
		send.mockResolvedValue(null)
		uploads.mockResolvedValue([uploadFactory.build({ id: videoId, channelId })])
		video.mockResolvedValue(videoInfoFactory.build({ id: videoId, channelId }))
	})

	afterEach(() => {
		gate.mockReset()
		send.mockReset()
		uploads.mockReset()
		video.mockReset()
	})

	describeAuthz([{ method: 'POST', path: '/api/aislist/reports', handler: POST }])

	it("reports a video's own channel, whatever channel the body names", async () => {
		const { response, userId } = await report({ videoId, channelId: 'UCsomeoneelse00000000000' })

		expect(response.status).toBe(204)
		expect(send).toHaveBeenCalledWith({ userId, videoId, channelId })
		expect(listBlockedChannels(userId)).toEqual([])
	})

	it('reports a channel with its newest video, and marks it when asked', async () => {
		const { response, userId } = await report({ channelId, exclude: true })

		expect(response.status).toBe(204)
		expect(send).toHaveBeenCalledWith({ userId, videoId, channelId })
		expect(listBlockedChannels(userId).map((channel) => channel.id)).toEqual([channelId])
	})

	it('answers 429 while reports are paused, and marks nothing', async () => {
		send.mockResolvedValue({ retryAfter: 60 })
		const { response, userId } = await report({ videoId, exclude: true })

		expect(response.status).toBe(429)
		expect(response.headers.get('Retry-After')).toBe('60')
		expect(listBlockedChannels(userId)).toEqual([])
	})

	it('looks nothing up while reporting is off', async () => {
		gate.mockImplementation(() => {
			throw new HttpError(404, 'NOT_FOUND', 'Not found')
		})
		const { response } = await report({ videoId })

		expect(response.status).toBe(404)
		expect(video).not.toHaveBeenCalled()
	})

	it.each([
		[{}, 400, 'INVALID_CHANNEL_ID'],
		[{ videoId: 'nope' }, 400, 'INVALID_VIDEO_ID'],
	])('refuses the body %p', async (body, status, code) => {
		const { response } = await report(body)

		expect(response.status).toBe(status)
		expect(errorBody.assert(await response.json()).error.code).toBe(code)
		expect(send).not.toHaveBeenCalled()
	})

	it('skips videos the reviewers could not watch', async () => {
		uploads.mockResolvedValue([
			uploadFactory.build({ channelId, membersOnly: true }),
			uploadFactory.build({ channelId, scheduledAt: Date.now() + 60_000 }),
			uploadFactory.build({ id: videoId, channelId }),
		])
		const { userId } = await report({ channelId })

		expect(send).toHaveBeenCalledWith({ userId, videoId, channelId })
	})

	it('refuses a channel without public videos', async () => {
		uploads.mockResolvedValue([uploadFactory.build({ channelId, membersOnly: true })])
		const { response } = await report({ channelId })

		expect(response.status).toBe(422)
		expect(send).not.toHaveBeenCalled()
	})
})
