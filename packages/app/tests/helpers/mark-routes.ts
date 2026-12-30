import { beforeAll, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'

import { db } from '#/server/db'
import type { User } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

export function describeMarkRoutes({
	path,
	handlers: { PUT, DELETE },
	id,
	errorCode,
	marked,
}: {
	path: string
	handlers: { PUT: APIRoute; DELETE: APIRoute }
	id: string
	errorCode: 'INVALID_VIDEO_ID' | 'INVALID_CHANNEL_ID'
	marked: (userId: string) => { id: string }[]
}): void {
	let aliceUser: User

	beforeAll(async () => {
		const userId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
		aliceUser = await userRowFactory
			.transient({ db })
			.create({ id: userId, username: `alice-${userId}` })
	})

	/* No body or Origin: the middleware exempts bearer requests. */
	async function send(handler: APIRoute, method: string, target = id) {
		const request = new Request(`http://localhost${path}/${target}`, { method })

		const response = await handler(
			apiContextStub(request, { params: { id: target }, locals: { user: aliceUser } }),
		)

		const text = await response.text()
		const body: unknown = text === '' ? null : JSON.parse(text)

		return { status: response.status, body }
	}

	describeAuthz([
		{ method: 'PUT', path: `${path}/${id}`, handler: PUT, params: { id } },
		{ method: 'DELETE', path: `${path}/${id}`, handler: DELETE, params: { id } },
	])

	it('marks the id once however often it is put, and answers 204', async () => {
		const puts = [await send(PUT, 'PUT'), await send(PUT, 'PUT')]

		expect({ puts, stored: marked(aliceUser.id).map((entry) => entry.id) }).toEqual({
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

		expect({ deletes, stored: marked(aliceUser.id).map((entry) => entry.id) }).toEqual({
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
	] as const)('answers 400 to a %s of a malformed id', async (method, handler) => {
		expect(
			await send(handler, method, errorCode === 'INVALID_VIDEO_ID' ? 'too-short' : 'not-a-channel'),
		).toMatchObject({
			status: 400,
			body: { error: { code: errorCode } },
		})
	})
}
