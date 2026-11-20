import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { appSessionBody, errorBody } from '#tests/helpers/app-api'
import { apiContextStub } from '#tests/setup/astro'

import * as auth from '../../../server/auth'
import { tokenService } from '../../../server/auth/token-service'
import { db } from '../../../server/db'
import { PasswordBusyError } from '../../../server/password-work'
import { POST } from './register'

interface RegisterBody {
	username?: string
	password?: string
	client?: string
	invitation?: string
	displayName?: string
	email?: string
	deviceName?: string
}

/* Registration allows 3 per address per hour, so each test brings its own. */
function submit(body: RegisterBody, clientAddress: string) {
	const context = apiContextStub(
		new Request('http://localhost/api/auth/register', {
			method: 'POST',
			body: JSON.stringify({
				username: 'alice',
				password: 'correct horse battery',
				client: 'ios',
				...body,
			}),
		}),
		{ clientAddress },
	)

	// oxlint-disable-next-line eslint/new-cap
	return { context, response: POST(context) }
}

describe('POST /api/auth/register', () => {
	let register: Mock<typeof auth.register>

	beforeEach(() => {
		spyOn(auth, 'registrationState').mockReturnValue('open')
		register = spyOn(auth, 'register')
	})

	afterEach(() => {
		register.mockRestore()
		spyOn(auth, 'registrationState').mockRestore()
	})

	describe('when the account is created', () => {
		it('opens an app session and answers 201 with the sign-in body and no cookie', async () => {
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

			const created = await userRowFactory
				.transient({ db })
				.create({ id, username: `new-${id}`, displayName: 'Alice' })

			register.mockResolvedValue(created)

			const { context, response } = submit(
				{ username: created.username, displayName: 'Alice', deviceName: 'iPhone' },
				'198.51.100.101',
			)

			const answer = await response
			const body = await appSessionBody(answer)

			expect(answer.status).toBe(201)
			expect(answer.headers.get('Cache-Control')).toBe('no-store')
			expect(answer.headers.has('Set-Cookie')).toBe(false)
			expect([...context.cookies.headers()]).toEqual([])
			expect(body.user).toMatchObject({ id: created.id, displayName: 'Alice' })

			expect(tokenService.listSessions(created.id)).toMatchObject([
				{ id: body.session.id, client: 'ios', deviceName: 'iPhone' },
			])
		})

		it('passes the invitation, name and email to the shared registration', async () => {
			register.mockResolvedValue('INVITE_INVALID')

			await submit(
				{ invitation: 'ABCDEF', displayName: 'Alice', email: 'alice@example.test' },
				'198.51.100.102',
			).response

			expect(register).toHaveBeenCalledWith('alice', 'correct horse battery', {
				inviteCode: 'ABCDEF',
				displayName: 'Alice',
				email: 'alice@example.test',
				repeatPassword: undefined,
			})
		})
	})

	describe('when registration is refused', () => {
		it('answers 403 REGISTRATION_CLOSED', async () => {
			register.mockResolvedValue('REGISTRATION_CLOSED')

			const answer = await submit({}, '198.51.100.103').response

			expect(answer.status).toBe(403)
			expect(await errorBody(answer)).toMatchObject({ error: { code: 'REGISTRATION_CLOSED' } })
		})

		it('answers 409 USERNAME_TAKEN', async () => {
			register.mockResolvedValue('USERNAME_IS_ALREADY_TAKEN')

			const answer = await submit({}, '198.51.100.104').response

			expect(answer.status).toBe(409)
			expect(await errorBody(answer)).toMatchObject({ error: { code: 'USERNAME_TAKEN' } })
		})

		it.each(['PASSWORD_TOO_SHORT', 'INVALID_USERNAME', 'INVITE_INVALID'] as const)(
			'answers 422 INVALID_REGISTRATION with the policy message for %s',
			async (error) => {
				register.mockResolvedValue(error)

				const answer = await submit({}, `198.51.100.${110 + error.length}`).response
				const body = await errorBody(answer)

				expect(answer.status).toBe(422)
				expect(body.error.code).toBe('INVALID_REGISTRATION')
				expect(body.error.message).not.toBe('')
			},
		)
	})

	describe('under load', () => {
		it('answers 503 with Retry-After while the password queue is full', async () => {
			register.mockRejectedValue(new PasswordBusyError())

			const answer = await submit({}, '198.51.100.130').response

			expect(answer.status).toBe(503)
			expect(answer.headers.get('Retry-After')).not.toBeNull()
			expect(await errorBody(answer)).toMatchObject({ error: { code: 'SERVER_BUSY' } })
		})

		it('answers 429 with Retry-After after three registrations from one address', async () => {
			register.mockResolvedValue('INVITE_INVALID')
			const address = '198.51.100.131'

			for (let attempt = 0; attempt < 3; attempt += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- the limiter counts attempts in order
				await submit({}, address).response
			}

			const answer = await submit({}, address).response

			expect(answer.status).toBe(429)
			expect(Number(answer.headers.get('Retry-After'))).toBeGreaterThan(0)
		})
	})

	describe('with an invalid body', () => {
		it.each<[string, RegisterBody]>([
			['an unknown client', { client: 'android' }],
			['an over-long email', { email: `${'a'.repeat(330)}@example.test` }],
		])('answers 400 for %s', async (_name, body) => {
			const answer = await submit(body, '198.51.100.140').response

			expect(answer.status).toBe(400)
		})
	})
})
