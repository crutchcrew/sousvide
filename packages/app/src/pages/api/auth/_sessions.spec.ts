import { password } from 'bun'
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { appSessionBody, errorBody, sessionListBody } from '#tests/helpers/app-api'
import { apiContextStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import * as auth from '../../../server/auth'
import { openAppSession } from '../../../server/auth/session'
import { tokenService } from '../../../server/auth/token-service'
import { db } from '../../../server/db'
import { PasswordBusyError } from '../../../server/password-work'
import { recordSignInFailure } from '../../../server/signin-backoff'
import { toUser } from '../../../server/user'
import { GET, POST } from './sessions/index'

const get = GET

function uniqueId(): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, 16)
}

async function createUser() {
	const id = uniqueId()

	const row = await userRowFactory.transient({ db }).create({
		id,
		username: `user-${id}`,
		displayName: 'Alice',
		passwordHash: await password.hash('correct horse battery'),
	})

	return row
}

interface SignInBody {
	username?: string
	password?: string
	client?: string
	deviceName?: string
	appVersion?: string
}

function post(text: string, clientAddress: string) {
	const context = apiContextStub(
		new Request('http://localhost/api/auth/sessions', { method: 'POST', body: text }),
		{ clientAddress },
	)

	// oxlint-disable-next-line eslint/new-cap
	return { context, response: POST(context) }
}

function signIn(body: SignInBody, clientAddress = '192.0.2.10') {
	return post(JSON.stringify(body), clientAddress)
}

describe('/api/auth/sessions', () => {
	describe('POST', () => {
		let restoreHashing: () => void

		beforeAll(() => {
			restoreHashing = fakePasswordHashing()
		})

		afterAll(() => {
			restoreHashing()
		})

		describe('with the right password', () => {
			it('opens an app session and returns the tokens and the public user', async () => {
				const alice = await createUser()

				const { response } = signIn({
					username: alice.username,
					password: 'correct horse battery',
					client: 'ios',
					deviceName: 'Alice’s iPhone',
					appVersion: '1.0',
				})

				const answer = await response
				const body = await appSessionBody(answer)

				expect(answer.status).toBe(201)
				expect(answer.headers.get('Cache-Control')).toBe('no-store')

				expect(body).toMatchObject({
					tokenType: 'Bearer',
					expiresIn: 600,
					user: {
						id: alice.id,
						username: alice.username,
						displayName: 'Alice',
						email: null,
						avatarUrl: null,
						role: alice.role,
						createdAt: alice.createdAt.toISOString(),
					},
				})

				expect(Object.keys(body.user).toSorted()).toEqual(
					['avatarUrl', 'createdAt', 'displayName', 'email', 'id', 'role', 'username'].toSorted(),
				)

				expect(await tokenService.verifyAccess(body.accessToken)).toEqual({
					sub: alice.id,
					sid: body.session.id,
				})

				expect(tokenService.listSessions(alice.id)).toMatchObject([
					{ id: body.session.id, client: 'ios', deviceName: 'Alice’s iPhone' },
				])
			})

			it('sets no cookie', async () => {
				const alice = await createUser()

				const { context, response } = signIn({
					username: alice.username,
					password: 'correct horse battery',
					client: 'ios',
				})

				const answer = await response

				expect(answer.status).toBe(201)
				expect(answer.headers.has('Set-Cookie')).toBe(false)
				expect([...context.cookies.headers()]).toEqual([])
			})

			it('signs a TV in with a password, as its fallback to pairing', async () => {
				const alice = await createUser()

				const { response } = signIn({
					username: alice.username,
					password: 'correct horse battery',
					client: 'tvos',
					deviceName: 'Living room Apple TV',
				})

				const body = await appSessionBody(await response)

				expect(tokenService.listSessions(alice.id)).toMatchObject([
					{ id: body.session.id, client: 'tvos', deviceName: 'Living room Apple TV' },
				])
			})
		})

		describe('with the wrong password', () => {
			it('answers 401 INVALID_CREDENTIALS', async () => {
				const alice = await createUser()

				const { response } = signIn({ username: alice.username, password: 'wrong', client: 'ios' })

				const answer = await response

				expect(answer.status).toBe(401)
				expect(await errorBody(answer)).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } })
			})

			it('answers the same for an unknown username', async () => {
				const { response } = signIn({
					username: `nobody-${uniqueId()}`,
					password: 'wrong',
					client: 'ios',
				})

				const answer = await response

				expect(answer.status).toBe(401)
				expect(await errorBody(answer)).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } })
			})
		})

		describe('with an invalid body', () => {
			it.each([
				['an unknown client', { username: 'a', password: 'b', client: 'android' }],
				['a missing password', { username: 'a', client: 'ios' }],
				[
					'a device name over 64 characters',
					{ username: 'a', password: 'b', client: 'ios', deviceName: 'x'.repeat(65) },
				],
				[
					'an app version over 32 characters',
					{ username: 'a', password: 'b', client: 'ios', appVersion: 'x'.repeat(33) },
				],
			])('answers 400 for %s', async (_name, body) => {
				const { response } = signIn(body)

				const answer = await response

				expect(answer.status).toBe(400)
			})

			it('answers 400 for text that is not JSON', async () => {
				const { response } = post('not json', '192.0.2.10')

				const answer = await response

				expect(answer.status).toBe(400)
			})

			it('answers 413 for a body over 2 KiB', async () => {
				const { response } = signIn({ username: 'a', password: 'x'.repeat(3000), client: 'ios' })

				const answer = await response

				expect(answer.status).toBe(413)
			})
		})

		describe('under the sign-in backoff the form shares', () => {
			it('answers 429 with Retry-After after ten failures for the pair', async () => {
				const alice = await createUser()
				const address = '192.0.2.77'

				for (let failure = 0; failure < 10; failure += 1) {
					recordSignInFailure(alice.username, address)
				}

				const { response } = signIn(
					{ username: alice.username, password: 'correct horse battery', client: 'ios' },
					address,
				)

				const answer = await response

				expect(answer.status).toBe(429)
				expect(Number(answer.headers.get('Retry-After'))).toBeGreaterThan(0)
				expect(answer.headers.get('Cache-Control')).toBe('no-store')
				expect(answer.headers.has('Set-Cookie')).toBe(false)
			})
		})

		describe('when the password queue is full', () => {
			it('answers 503 SERVER_BUSY with Retry-After', async () => {
				const busy = spyOn(auth, 'signIn').mockRejectedValue(new PasswordBusyError())

				try {
					const { response } = signIn(
						{ username: 'busy-user', password: 'x', client: 'ios' },
						'192.0.2.88',
					)

					const answer = await response

					expect(answer.status).toBe(503)
					expect(answer.headers.get('Retry-After')).not.toBeNull()
					expect(await errorBody(answer)).toMatchObject({ error: { code: 'SERVER_BUSY' } })
				} finally {
					busy.mockRestore()
				}
			})
		})
	})

	describe('GET', () => {
		it('answers 401 to an anonymous caller', async () => {
			const answer = await get(apiContextStub(new Request('http://localhost/api/auth/sessions')))

			expect(answer.status).toBe(401)
		})

		it('lists the caller’s devices and marks the current one', async () => {
			const alice = await createUser()

			const phone = await openAppSession(alice.id, null, { client: 'ios', deviceName: 'iPhone' })
			const tablet = await openAppSession(alice.id, null, { client: 'ios', deviceName: 'iPad' })

			const answer = await get(
				apiContextStub(new Request('http://localhost/api/auth/sessions'), {
					locals: { user: toUser(alice), sessionId: phone.sessionId, credential: 'bearer' },
				}),
			)

			const body = await sessionListBody(answer)

			expect(answer.status).toBe(200)
			expect(answer.headers.get('Cache-Control')).toBe('no-store')

			expect(body.sessions).toHaveLength(2)

			expect(body.sessions.find((session) => session.id === phone.sessionId)).toMatchObject({
				deviceName: 'iPhone',
				current: true,
			})

			expect(body.sessions.find((session) => session.id === tablet.sessionId)).toMatchObject({
				deviceName: 'iPad',
				current: false,
			})
		})
	})
})
