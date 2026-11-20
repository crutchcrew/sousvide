import { describe, expect, it } from 'bun:test'

import { userFactory } from '#tests/factories/user'

import { HttpError } from '../../http'
import { invidiousAuthRoute } from './route'

const handler = invidiousAuthRoute(() => Response.json({ ok: true }))

describe('route', () => {
	it.each([
		{ user: null, apiToken: null, status: 403, body: { error: 'Request must be authenticated' } },
		{
			user: userFactory.build(),
			apiToken: { id: 'token', scopes: [':subscriptions*'] },
			status: 403,
			body: { error: 'Invalid scope' },
		},
		{
			user: userFactory.build(),
			apiToken: { id: 'token', scopes: ['GET:feed'] },
			status: 200,
			body: { ok: true },
		},
		{ user: userFactory.build(), apiToken: null, status: 200, body: { ok: true } },
	])(
		'authenticated routes enforce identity and scopes',
		async ({ user, apiToken, status, body }) => {
			const url = new URL('https://local.test/api/v1/auth/feed')

			const response = await handler(
				{
					request: new Request(url),
					url,
					params: {},
					locals: {
						user,
						apiToken: apiToken ? { id: apiToken.id, scopes: [...apiToken.scopes] } : null,
					},
				},
				true,
			)

			expect([
				response.status,
				await response.json(),
				response.headers.has('WWW-Authenticate'),
				response.headers.get('Cache-Control'),
			]).toEqual([status, body, false, 'no-store'])
		},
	)

	it('marks the error a handler throws no-store', async () => {
		const url = new URL('https://local.test/api/v1/auth/feed')

		const failing = invidiousAuthRoute(() => {
			throw new HttpError(409, 'WATCH_HISTORY_OFF', 'Watch history is disabled in preferences.')
		})

		const response = await failing(
			{ request: new Request(url), url, params: {}, locals: { user: userFactory.build() } },
			true,
		)

		expect([response.status, response.headers.get('Cache-Control')]).toEqual([409, 'no-store'])
	})
})
