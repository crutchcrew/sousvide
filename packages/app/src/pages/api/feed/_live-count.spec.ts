import { describe, expect, it, mock } from 'bun:test'

import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { uploadFactory, videoFactory } from '#tests/factories/video'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler, GET } from './live-count'

const { db } = createTestDb()

describe('GET /api/feed/live-count', () => {
	describeAuthz([{ method: 'GET', path: '/api/feed/live-count', handler: GET }])

	it('returns the number of live subscribed channels, uncached', async () => {
		const carolUser = await userRowFactory.transient({ db }).create({ displayName: 'Carol' })
		const liveChannel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

		await subscriptionFactory
			.transient({ db })
			.create({ userId: carolUser.id, channelId: liveChannel.id })

		const stream = await videoFactory
			.transient({ db })
			.create({ channelId: liveChannel.id, type: 'livestream', startedAt: new Date() })

		const fetchStreams = mock().mockResolvedValue([
			uploadFactory.build({ id: stream.id, channelId: liveChannel.id, type: 'livestream' }),
		])

		const request = new Request('https://video.example/api/feed/live-count')

		const response = await createGetHandler(
			db,
			fetchStreams,
		)(apiContextStub(request, { locals: { user: carolUser } }))

		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(await response.json()).toEqual({ count: 1 })
	})

	it('returns zero without subscriptions', async () => {
		const daveUser = await userRowFactory.transient({ db }).create({ displayName: 'Dave' })
		const request = new Request('https://video.example/api/feed/live-count')

		const response = await createGetHandler(
			db,
			mock().mockResolvedValue([]),
		)(apiContextStub(request, { locals: { user: daveUser } }))

		expect(await response.json()).toEqual({ count: 0 })
	})
})
