import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'
import type { APIRoute } from 'astro'

import * as refresh from '#/features/channel/jobs/refresh-channels'
import * as channels from '#/server/channel'
import { db } from '#/server/db'
import { getSubscriptions } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE, PUT } from './[channelId]'

const userId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory
	.transient({ db })
	.create({ id: userId, username: `alice-${userId}` })

/* A channel id of this run's own, so the subscription rows of earlier runs never match it. */
const channelId = `UC${userId.padEnd(22, 'a')}`

async function send(handler: APIRoute, method: string, target = channelId) {
	const request = new Request(`https://video.example/api/subscriptions/${target}`, { method })

	const response = await handler(
		apiContextStub(request, { params: { channelId: target }, locals: { user: aliceUser } }),
	)

	const text = await response.text()
	const body: unknown = text === '' ? null : JSON.parse(text)

	return { status: response.status, body }
}

describe('PUT, DELETE /api/subscriptions/:channelId', () => {
	describeAuthz([
		{
			method: 'PUT',
			path: '/api/subscriptions/UCuAXFkgsw1L7xaCfnd5JJOw',
			handler: PUT,
			params: { channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw' },
		},
		{
			method: 'DELETE',
			path: '/api/subscriptions/UCuAXFkgsw1L7xaCfnd5JJOw',
			handler: DELETE,
			params: { channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw' },
		},
	])

	describe('for a channel YouTube knows', () => {
		beforeEach(() => {
			spyOn(channels, 'getChannelInfo').mockResolvedValue({
				id: channelId,
				handle: 'zetakitchen',
				displayName: 'Zeta Kitchen',
				avatarUrl: 'https://yt3.ggpht.com/zeta=s88-c-k-c0x00ffffff-no-rj',
			})
			spyOn(refresh, 'refreshChannelNow').mockResolvedValue()
		})

		afterEach(async () => {
			mock.restore()
			await send(DELETE, 'DELETE')
		})

		it('answers the subscription as the list shows it, with a signed avatar', async () => {
			const { status, body } = await send(PUT, 'PUT')

			const subscription = type({
				avatar: /^https:\/\/video\.example\/ggpht\/zeta=s176\?/u,
				subscribedAt: 'string.date.iso',
			}).assert(body)

			expect({ status, subscription }).toMatchObject({
				status: 200,
				subscription: { id: channelId, name: 'Zeta Kitchen', handle: 'zetakitchen' },
			})
		})

		it('answers the same subscription to a repeated put, and keeps one row', async () => {
			const first = await send(PUT, 'PUT')
			const second = await send(PUT, 'PUT')

			expect({ second: second.body, stored: await getSubscriptions(aliceUser) }).toEqual({
				second: first.body,
				stored: [channelId],
			})
		})

		it('unsubscribes with 204, and again when the subscription is already gone', async () => {
			await send(PUT, 'PUT')

			const deletes = [await send(DELETE, 'DELETE'), await send(DELETE, 'DELETE')]

			expect({ deletes, stored: await getSubscriptions(aliceUser) }).toEqual({
				deletes: [
					{ status: 204, body: null },
					{ status: 204, body: null },
				],
				stored: [],
			})
		})
	})

	it.each([
		['PUT', PUT],
		['DELETE', DELETE],
	] as const)(
		'answers 400 INVALID_CHANNEL_ID to a %s of a malformed id',
		async (method, handler) => {
			expect(await send(handler, method, 'not-a-channel')).toMatchObject({
				status: 400,
				body: { error: { code: 'INVALID_CHANNEL_ID' } },
			})
		},
	)
})
