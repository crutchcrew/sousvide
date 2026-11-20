import { describe, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'

import { db } from '#/server/db'
import { listBlockedChannels } from '#/server/hidden'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE, PUT } from './[id]'

const userId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory
	.transient({ db })
	.create({ id: userId, username: `alice-${userId}` })

const id = 'UCuAXFkgsw1L7xaCfnd5JJOw'

/** No body and no `Origin` header: what a bearer request looks like once the middleware has exempted it. */
async function send(handler: APIRoute, method: string, target = id) {
	const request = new Request(`http://localhost/api/feed/feedback/channels/${target}`, { method })

	const response = await handler(
		apiContextStub(request, { params: { id: target }, locals: { user: aliceUser } }),
	)

	const text = await response.text()
	const body: unknown = text === '' ? null : JSON.parse(text)

	return { status: response.status, body }
}

function marked(): string[] {
	return listBlockedChannels(aliceUser.id).map((entry) => entry.id)
}

describe('PUT, DELETE /api/feed/feedback/channels/:id', () => {
	describeAuthz([
		{ method: 'PUT', path: `/api/feed/feedback/channels/${id}`, handler: PUT, params: { id } },
		{
			method: 'DELETE',
			path: `/api/feed/feedback/channels/${id}`,
			handler: DELETE,
			params: { id },
		},
	])

	it('marks the channel not recommended once however often it is put, and answers 204', async () => {
		const puts = [await send(PUT, 'PUT'), await send(PUT, 'PUT')]

		expect({ puts, stored: marked() }).toEqual({
			puts: [
				{ status: 204, body: null },
				{ status: 204, body: null },
			],
			stored: [id],
		})
	})

	it('takes the mark back, and answers 204 again when it is already gone', async () => {
		await send(PUT, 'PUT')

		const deletes = [await send(DELETE, 'DELETE'), await send(DELETE, 'DELETE')]

		expect({ deletes, stored: marked() }).toEqual({
			deletes: [
				{ status: 204, body: null },
				{ status: 204, body: null },
			],
			stored: [],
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
