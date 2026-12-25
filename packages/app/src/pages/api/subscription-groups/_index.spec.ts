import { beforeAll, describe, expect, it } from 'bun:test'

import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { db } from '#/server/db'
import { getSubscriptions, type User } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE, PATCH } from './[groupId]'
import { GET, POST } from './index'

/* The handlers use the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const [alice, bob] = await Promise.all(
	['a', 'b'].map(async (letter) => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: `${letter}${suffix.slice(1, 16)}`, username: `${letter}-${suffix}` })

		return user
	}),
)

const channel = await channelFactory.transient({ db }).create({ id: `UC${suffix.slice(0, 22)}` })

const created = type({ id: 'string' })

interface Call {
	user?: User
	method?: string
	groupId?: string
	body?: { name?: string; channelIds?: string[] | string; removeChannelIds?: string[] }
}

async function send(handler: APIRoute, { user = alice, method, groupId, body }: Call = {}) {
	const request = new Request('http://localhost/api/subscription-groups', {
		method,
		body: body && JSON.stringify(body),
	})

	const response = await handler(apiContextStub(request, { params: { groupId }, locals: { user } }))
	const text = await response.text()
	const parsed: unknown = text === '' ? null : JSON.parse(text)

	return {
		status: response.status,
		location: response.headers.get('Location'),
		body: parsed,
	}
}

describe('/api/subscription-groups', () => {
	const item = '/api/subscription-groups/x'

	describeAuthz([
		{ method: 'GET', path: '/api/subscription-groups', handler: GET },
		{ method: 'POST', path: '/api/subscription-groups', handler: POST },
		{ method: 'PATCH', path: item, handler: PATCH, params: { groupId: 'x' } },
		{ method: 'DELETE', path: item, handler: DELETE, params: { groupId: 'x' } },
	])

	beforeAll(async () => {
		await subscriptionFactory.transient({ db }).create({ userId: alice.id, channelId: channel.id })
	})

	it('creates, lists, changes and deletes a group, and keeps the subscription', async () => {
		const response = await send(POST, {
			method: 'POST',
			body: { name: 'News', channelIds: [channel.id] },
		})

		const groupId = created.assert(response.body).id
		const group = { id: groupId, name: 'News', channelIds: [channel.id] }

		expect(response).toEqual({
			status: 201,
			location: `/api/subscription-groups/${groupId}`,
			body: group,
		})
		expect(await send(GET)).toMatchObject({ status: 200, body: { groups: [group] } })
		expect(
			await send(PATCH, {
				method: 'PATCH',
				groupId,
				body: { name: 'World', removeChannelIds: [channel.id] },
			}),
		).toMatchObject({ status: 200, body: { id: groupId, name: 'World', channelIds: [] } })
		expect(await send(DELETE, { method: 'DELETE', groupId })).toMatchObject({
			status: 204,
			body: null,
		})
		expect(await send(GET)).toMatchObject({ body: { groups: [] } })
		expect(await getSubscriptions(alice)).toEqual([channel.id])
	})

	it("answers 404 GROUP_NOT_FOUND to a change of another account's group", async () => {
		const response = await send(POST, { method: 'POST', body: { name: 'Private' } })
		const groupId = created.assert(response.body).id
		const missing = { status: 404, body: { error: { code: 'GROUP_NOT_FOUND' } } }

		expect(
			await send(PATCH, { user: bob, method: 'PATCH', groupId, body: { name: 'Mine' } }),
		).toMatchObject(missing)
		expect(await send(DELETE, { user: bob, method: 'DELETE', groupId })).toMatchObject(missing)
		expect(await send(GET, { user: bob })).toMatchObject({ body: { groups: [] } })
		expect(await send(GET)).toMatchObject({ body: { groups: [{ id: groupId, name: 'Private' }] } })
	})

	it.each([{}, { name: 'News', channelIds: 'UC' }])(
		'answers 400 INVALID_BODY to %p',
		async (body) => {
			expect(await send(POST, { method: 'POST', body })).toMatchObject({
				status: 400,
				body: { error: { code: 'INVALID_BODY' } },
			})
		},
	)
})
