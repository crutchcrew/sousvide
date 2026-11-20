import { describe, expect, it } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'

import { db } from '../db'
import { openAppSession, startSession } from './session'
import { tokenService } from './token-service'

function uniqueId(): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, 16)
}

async function createUser() {
	const id = uniqueId()
	const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })

	return row
}

describe('session', () => {
	describe('openAppSession', () => {
		it('returns the tokens and records an app session without cookies', async () => {
			const user = await createUser()

			const session = await openAppSession(user.id, 'Sousvide/1.0 CFNetwork', {
				client: 'ios',
				deviceName: 'Paul’s iPhone',
				appVersion: '1.0',
			})

			expect(session).toMatchObject({ expiresIn: 600 })

			expect(await tokenService.verifyAccess(session.accessToken)).toEqual({
				sub: user.id,
				sid: session.sessionId,
			})

			expect(tokenService.listSessions(user.id)).toMatchObject([
				{ id: session.sessionId, client: 'ios', deviceName: 'Paul’s iPhone' },
			])

			expect(session.refreshExpiresAt.getTime() - Date.now()).toBeGreaterThan(364 * 86_400_000)
		})

		it('issues a refresh token the token service accepts', async () => {
			const user = await createUser()
			const session = await openAppSession(user.id, null, { client: 'ios' })

			expect(await tokenService.rotate(session.refreshToken)).toMatchObject({
				status: 'rotated',
				claims: { sub: user.id, sid: session.sessionId },
			})
		})
	})

	describe('startSession', () => {
		it('still opens a web session and sets both cookies', async () => {
			const user = await createUser()
			const cookies = cookiesStub()

			await startSession(cookies, user.id, null)

			expect([...cookies.headers()]).toHaveLength(2)
			expect(tokenService.listSessions(user.id)).toMatchObject([{ client: 'web' }])
		})
	})
})
