import { describe, expect, it } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { apiContextStub, cookiesStub } from '#tests/setup/astro'

import { openAppSession, startSession } from '../../../../server/auth/session'
import { tokenService } from '../../../../server/auth/token-service'
import { db } from '../../../../server/db'
import { toUser } from '../../../../server/user'
import { DELETE } from './[id]'

async function createUser() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })

	return row
}

function revoke(
	id: string,
	caller: {
		user: Awaited<ReturnType<typeof createUser>>
		sessionId: string
		credential: 'bearer' | 'cookie'
	},
) {
	const context = apiContextStub(
		new Request(`http://localhost/api/auth/sessions/${id}`, { method: 'DELETE' }),
		{
			params: { id },
			locals: {
				user: toUser(caller.user),
				sessionId: caller.sessionId,
				credential: caller.credential,
			},
		},
	)

	// oxlint-disable-next-line eslint/new-cap
	return { context, response: DELETE(context) }
}

describe('DELETE /api/auth/sessions/:id', () => {
	describe('with a session id', () => {
		it('revokes another of the caller’s devices and answers 204', async () => {
			const alice = await createUser()
			const phone = await openAppSession(alice.id, null, { client: 'ios', deviceName: 'iPhone' })
			const tablet = await openAppSession(alice.id, null, { client: 'ios', deviceName: 'iPad' })

			const answer = await revoke(tablet.sessionId, {
				user: alice,
				sessionId: phone.sessionId,
				credential: 'bearer',
			}).response

			expect(answer.status).toBe(204)
			expect(tokenService.listSessions(alice.id).map((session) => session.id)).toEqual([
				phone.sessionId,
			])

			expect(await tokenService.verifyAccess(tablet.accessToken)).toBeNull()
		})

		it('answers 404 and leaves the session alone when it is another user’s', async () => {
			const alice = await createUser()
			const bob = await createUser()
			const phone = await openAppSession(alice.id, null, { client: 'ios' })
			const bobsPhone = await openAppSession(bob.id, null, { client: 'ios' })

			const answer = await revoke(bobsPhone.sessionId, {
				user: alice,
				sessionId: phone.sessionId,
				credential: 'bearer',
			}).response

			expect(answer.status).toBe(404)
			expect(tokenService.listSessions(bob.id)).toHaveLength(1)
		})

		it('answers 404 for an unknown id', async () => {
			const alice = await createUser()
			const phone = await openAppSession(alice.id, null, { client: 'ios' })

			const answer = await revoke('nope', {
				user: alice,
				sessionId: phone.sessionId,
				credential: 'bearer',
			}).response

			expect(answer.status).toBe(404)
		})
	})

	describe('with current', () => {
		it('signs an app out without setting any cookie', async () => {
			const alice = await createUser()
			const phone = await openAppSession(alice.id, null, { client: 'ios' })

			const { context, response } = revoke('current', {
				user: alice,
				sessionId: phone.sessionId,
				credential: 'bearer',
			})

			const answer = await response

			expect(answer.status).toBe(204)
			expect(answer.headers.has('Set-Cookie')).toBe(false)
			expect([...context.cookies.headers()]).toEqual([])
			expect(tokenService.listSessions(alice.id)).toEqual([])
			expect(await tokenService.verifyAccess(phone.accessToken)).toBeNull()
		})

		it('signs a browser out and clears its cookies', async () => {
			const alice = await createUser()
			const cookies = cookiesStub()
			await startSession(cookies, alice.id, null)
			const [session] = tokenService.listSessions(alice.id)

			const { context, response } = revoke('current', {
				user: alice,
				sessionId: session.id,
				credential: 'cookie',
			})

			const answer = await response

			expect(answer.status).toBe(204)
			expect([...context.cookies.headers()].length).toBeGreaterThan(0)
			expect(tokenService.listSessions(alice.id)).toEqual([])
		})
	})
})
