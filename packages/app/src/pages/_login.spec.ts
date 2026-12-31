import { describe, expect, it, mock } from 'bun:test'

import type { attemptSignIn } from '#/server/auth/attempt'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { createLogin } from './login'

const { db } = createTestDb()

const owner = await userRowFactory.transient({ db }).create()

const locals = { user: userFactory.build() }

const LOGIN_FIELDS = { email: 'alice', password: 'secret', action: 'signin' }

function request(fields = LOGIN_FIELDS): Request {
	return new Request('https://local.test/login', {
		method: 'POST',
		body: new URLSearchParams(fields),
	})
}

describe('login', () => {
	it.each([false, true])(
		'native login emits exactly one client-compatible SID cookie (https=%s)',
		async (https) => {
			const handler = createLogin({
				attempt: mock<typeof attemptSignIn>().mockResolvedValue({ status: 'ok', user: owner }),
				issue: () => ({ id: 'id', token: `svt_${'a'.repeat(43)}` }),
				ipRetry: () => null,
				https,
			})

			const response = await handler(
				{ request: request(), clientAddress: '192.0.2.95', locals },
				true,
			)

			const cookies = response.headers.getSetCookie()
			expect([response.status, response.headers.get('Location'), cookies]).toEqual([
				302,
				'/',
				[
					`SID=svt_${'a'.repeat(43)}; Path=/; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}; Max-Age=63072000`,
				],
			])
			expect(cookies[0].split(';')[0]).toBe(`SID=svt_${'a'.repeat(43)}`)
			expect(/SID=(?<token>[^;]+)/u.exec(cookies[0])?.groups?.token).toBe(`svt_${'a'.repeat(43)}`)
			expect(response.headers.has('WWW-Authenticate')).toBe(false)
		},
	)

	it('wrong credentials retain Yattee text and rate limits carry Retry-After', async () => {
		const invalid = createLogin({
			attempt: mock<typeof attemptSignIn>().mockResolvedValue({
				status: 'invalid',
				error: 'INVALID_USERNAME_OR_PASSWORD',
			}),
			ipRetry: () => null,
		})

		const response = await invalid(
			{ request: request(), clientAddress: '192.0.2.96', locals },
			true,
		)

		expect([response.status, await response.text()]).toEqual([401, 'Wrong username or password'])
		const limited = createLogin({ ipRetry: () => 30 })
		const denied = await limited({ request: request(), clientAddress: '192.0.2.96', locals }, true)
		expect([denied.status, denied.headers.get('Retry-After')]).toEqual([429, '30'])
	})

	it('registration requests are rejected without sign-in or token issuance', async () => {
		const attempt = mock<typeof attemptSignIn>().mockResolvedValue({ status: 'ok', user: owner })
		const handler = createLogin({ attempt, ipRetry: () => null })

		const response = await handler(
			{
				request: request({ email: 'alice', password: 'secret', action: 'register' }),
				clientAddress: '192.0.2.97',
				locals,
			},
			true,
		)

		expect(response.status).toBe(400)
		expect(attempt).not.toHaveBeenCalled()
	})
})
