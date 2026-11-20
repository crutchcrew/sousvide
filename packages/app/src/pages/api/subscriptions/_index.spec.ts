import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler, GET } from './index'

const { db } = createTestDb()

describe('GET /api/subscriptions', () => {
	describeAuthz([{ method: 'GET', path: '/api/subscriptions', handler: GET }])

	describe('for a subscribed user', () => {
		it('lists the channels by name with signed avatars, uncached', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

			const zetaChannel = await channelFactory.transient({ db }).create({
				title: 'Zeta Kitchen',
				handle: 'zetakitchen',
				avatarUrl: 'https://yt3.ggpht.com/zeta=s88-c-k-c0x00ffffff-no-rj',
			})

			const alphaChannel = await channelFactory.transient({ db }).create({
				title: 'Alpha Garage',
				handle: null,
				avatarUrl: null,
			})

			await subscriptionFactory.transient({ db }).create({
				userId: aliceUser.id,
				channelId: zetaChannel.id,
				createdAt: new Date('2026-02-03T04:05:06.000Z'),
			})
			await subscriptionFactory.transient({ db }).create({
				userId: aliceUser.id,
				channelId: alphaChannel.id,
				createdAt: new Date('2026-01-02T03:04:05.000Z'),
			})

			const request = new Request('http://localhost/api/subscriptions')

			const response = await createGetHandler(db)(
				apiContextStub(request, { locals: { user: aliceUser } }),
			)

			const body = type({ channels: type({ avatar: 'string | null' }).array() }).assert(
				await response.json(),
			)

			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(body).toMatchObject({
				channels: [
					{
						id: alphaChannel.id,
						name: 'Alpha Garage',
						handle: null,
						avatar: null,
						subscribedAt: '2026-01-02T03:04:05.000Z',
					},
					{
						id: zetaChannel.id,
						name: 'Zeta Kitchen',
						handle: 'zetakitchen',
						subscribedAt: '2026-02-03T04:05:06.000Z',
					},
				],
			})
			expect(body.channels[1]?.avatar).toMatch(/^http:\/\/localhost\/ggpht\/zeta=s176\?/u)
		})
	})
})
