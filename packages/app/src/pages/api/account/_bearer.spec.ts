import { password } from 'bun'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'
import sharp from 'sharp'

import { openAppSession } from '#/server/auth/session'
import { db } from '#/server/db'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import * as session from '../auth/sessions/[id]'
import * as avatar from './avatar'
import * as account from './index'
import * as passwordRoute from './password'
import * as preferences from './preferences'
import * as tokens from './tokens/[id]'

const CURRENT = 'correct horse battery'

const json = { 'Content-Type': 'application/json' }

interface Write {
	name: string
	handler: APIRoute
	path: string
	method: string
	params?: Record<string, string>
	headers?: Record<string, string>
	body?: (username: string) => BodyInit | Promise<BodyInit>
}

/* The session and the account go last: they end what the others need. */
const WRITES: Write[] = [
	{
		name: 'PATCH /api/account',
		handler: account.PATCH,
		path: '/api/account',
		method: 'PATCH',
		body: () => JSON.stringify({ displayName: 'Alice' }),
	},
	{
		// The one preference a browser also keeps in a cookie.
		name: 'PATCH /api/account/preferences',
		handler: preferences.PATCH,
		path: '/api/account/preferences',
		method: 'PATCH',
		body: () => JSON.stringify({ colorScheme: 'dark' }),
	},
	{
		name: 'PUT /api/account/avatar',
		handler: avatar.PUT,
		path: '/api/account/avatar',
		method: 'PUT',
		headers: {},
		body: async () => {
			const png = await sharp({
				create: { width: 40, height: 40, channels: 3, background: '#e76f51' },
			})
				.png()
				.toBuffer()

			return new Uint8Array(png)
		},
	},
	{
		name: 'DELETE /api/account/avatar',
		handler: avatar.DELETE,
		path: '/api/account/avatar',
		method: 'DELETE',
	},
	{
		name: 'DELETE /api/account/tokens/all',
		handler: tokens.DELETE,
		path: '/api/account/tokens/all',
		method: 'DELETE',
		params: { id: 'all' },
	},
	{
		name: 'PUT /api/account/password',
		handler: passwordRoute.PUT,
		path: '/api/account/password',
		method: 'PUT',
		body: () => JSON.stringify({ currentPassword: CURRENT, newPassword: CURRENT }),
	},
	{
		name: 'DELETE /api/auth/sessions/current',
		handler: session.DELETE,
		path: '/api/auth/sessions/current',
		method: 'DELETE',
		params: { id: 'current' },
	},
	{
		name: 'DELETE /api/account',
		handler: account.DELETE,
		path: '/api/account',
		method: 'DELETE',
		body: (username) => JSON.stringify({ username, password: CURRENT }),
	},
]

describe('the account API for a bearer caller', () => {
	let restoreHashing: () => void
	let alice: Awaited<ReturnType<typeof userRowFactory.create>>
	let sessionId = ''

	beforeAll(async () => {
		restoreHashing = fakePasswordHashing()
		const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

		alice = await userRowFactory
			.transient({ db })
			.create({ id, username: `user-${id}`, passwordHash: await password.hash(CURRENT) })
		;({ sessionId } = await openAppSession(id, null, { client: 'ios' }))
	})

	afterAll(() => {
		restoreHashing()
	})

	it.each(WRITES)(
		'$name answers without a cookie or a redirect',
		async ({ handler, path, method, params, headers, body }) => {
			const request = new Request(`http://localhost${path}`, {
				method,
				headers: headers ?? json,
				body: await body?.(alice.username),
			})

			const context = apiContextStub(request, {
				params,
				locals: { user: toUser(alice), credential: 'bearer', sessionId },
				clientAddress: '192.0.2.70',
			})

			const response = await handler(context)

			expect([200, 204]).toContain(response.status)
			expect(response.headers.has('Location')).toBe(false)
			expect(response.headers.has('Set-Cookie')).toBe(false)
			expect([...context.cookies.headers()]).toEqual([])
			expect(response.headers.get('Cache-Control')).toBe('no-store')
		},
	)
})
