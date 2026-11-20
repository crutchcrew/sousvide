import { describe, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'

import { db } from '#/server/db'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { POST } from './click'

const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

/** No `Origin` header: what a bearer request looks like once the middleware has exempted it. */
function send(handler: APIRoute, videoId: string): Promise<Response> | Response {
	const request = new Request('http://localhost/api/feed/click', {
		method: 'POST',
		body: JSON.stringify({ videoId }),
	})

	return handler(apiContextStub(request, { locals: { user: aliceUser } }))
}

describe('POST /api/feed/click', () => {
	describeAuthz([{ method: 'POST', path: `/api/feed/click`, handler: POST }])

	it('records the click of a request without Origin, and answers 204', async () => {
		const response = await send(POST, 'dQw4w9WgXcQ')

		expect({ status: response.status, body: await response.text() }).toEqual({
			status: 204,
			body: '',
		})
	})

	it('returns 400 INVALID_VIDEO_ID for an invalid video id', async () => {
		const response = await send(POST, 'x')

		expect({ status: response.status, body: await response.json() }).toMatchObject({
			status: 400,
			body: { error: { code: 'INVALID_VIDEO_ID' } },
		})
	})
})
