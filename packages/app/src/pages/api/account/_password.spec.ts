import { password } from 'bun'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import { pairings } from '../../../server/auth/pairings'
import { openAppSession } from '../../../server/auth/session'
import { tokenService } from '../../../server/auth/token-service'
import { db } from '../../../server/db'
import { usersTable } from '../../../server/db/schema/users'
import { toUser } from '../../../server/user'
import { POST as pollPairing } from '../auth/pairings/token'
import { PUT } from './password'

const passwords = {
	currentPassword: 'correct horse battery',
	newPassword: 'a much longer passphrase 42',
}

async function change(body: string, credential: 'bearer' | 'cookie' = 'bearer') {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

	const row = await userRowFactory.transient({ db }).create({
		id,
		username: `user-${id}`,
		passwordHash: await password.hash(passwords.currentPassword),
	})

	const tv = pairings.start({ client: 'tvos', deviceName: 'Living room', appVersion: null })
	pairings.decide(tv?.userCode ?? '', id, 'approve')

	const own = await openAppSession(id, null, { client: 'ios' })
	const other = await openAppSession(id, null, { client: 'tvos' })
	const request = new Request('http://localhost/api/account/password', { method: 'PUT', body })

	const context = apiContextStub(request, {
		locals: { user: toUser(row), credential, sessionId: own.sessionId },
		clientAddress: '192.0.2.60',
	})

	// oxlint-disable-next-line eslint/new-cap
	const response = await PUT(context)
	const hash = db.select().from(usersTable).where(eq(usersTable.id, id)).get()?.passwordHash ?? ''

	const pollRequest = new Request('http://localhost/api/auth/pairings/token', {
		method: 'POST',
		body: JSON.stringify({ deviceCode: tv?.deviceCode }),
	})

	const paired = await pollPairing(apiContextStub(pollRequest))

	return { response, hash, own, other, paired, cookies: [...context.cookies.headers()] }
}

describe('PUT /api/account/password', () => {
	describeAuthz([{ method: 'PUT', path: `/api/account/password`, handler: PUT }])

	describe('with a password', () => {
		let restoreHashing: () => void

		beforeAll(() => {
			restoreHashing = fakePasswordHashing()
		})

		afterAll(() => {
			restoreHashing()
		})

		it.each(['bearer', 'cookie'] as const)(
			'changes it for a %s caller: 204, no cookie, the other sessions signed out and its own kept',
			async (credential) => {
				const { response, hash, own, other, cookies } = await change(
					JSON.stringify(passwords),
					credential,
				)

				const kept = await tokenService.rotate(own.refreshToken)
				const revoked = await tokenService.rotate(other.refreshToken)

				expect(response.status).toBe(204)
				expect(response.headers.get('Cache-Control')).toBe('no-store')
				expect(cookies).toEqual([])
				expect(await password.verify(passwords.newPassword, hash)).toBe(true)
				expect([kept.status, revoked.status]).toEqual(['rotated', 'invalid'])
			},
		)

		it('drops a TV pairing the user approved before the change: its poll gets no session', async () => {
			const { response, paired } = await change(JSON.stringify(passwords))

			expect([response.status, paired.status]).toEqual([204, 410])
			expect(await paired.json()).toEqual({
				error: { code: 'PAIRING_EXPIRED', message: 'This code has expired. Get a new one' },
			})
		})

		it.each([
			['the wrong current password', { currentPassword: 'not the password' }, 'INVALID_PASSWORD'],
			['a new password under the policy', { newPassword: 'short' }, 'PASSWORD_TOO_SHORT'],
		])('keeps the password and the sessions for %s', async (_name, wrong, code) => {
			const { response, hash, other, paired } = await change(
				JSON.stringify({ ...passwords, ...wrong }),
			)

			const stillValid = await tokenService.rotate(other.refreshToken)

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code } })
			expect(await password.verify(passwords.currentPassword, hash)).toBe(true)
			expect([stillValid.status, paired.status]).toEqual(['rotated', 201])
		})

		it.each([
			['a JSON body that is not an object', '"secret"', 400],
			['a form body', new URLSearchParams(passwords).toString(), 400],
			[
				'a JSON body over the cap',
				JSON.stringify({ ...passwords, padding: 'x'.repeat(5000) }),
				413,
			],
		])('refuses %s and keeps the password', async (_name, body, status) => {
			const { response, hash } = await change(body)

			expect(response.status).toBe(status)
			expect(await password.verify(passwords.currentPassword, hash)).toBe(true)
		})
	})
})
