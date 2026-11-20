import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { appSessionBody, errorBody } from '#tests/helpers/app-api'
import { apiContextStub } from '#tests/setup/astro'

import { openAppSession } from '../../../server/auth/session'
import { tokenService } from '../../../server/auth/token-service'
import { db } from '../../../server/db'
import { LIMITS } from '../../../server/limits'
import { POST } from './refresh'

function uniqueId(): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, 16)
}

async function startApp() {
	const id = uniqueId()
	const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })
	const session = await openAppSession(row.id, null, { client: 'ios' })

	return { row, session }
}

function refresh(refreshToken: string, clientAddress = '192.0.2.20') {
	const context = apiContextStub(
		new Request('http://localhost/api/auth/refresh', {
			method: 'POST',
			body: JSON.stringify({ refreshToken }),
		}),
		{ clientAddress },
	)

	// oxlint-disable-next-line eslint/new-cap
	return { context, response: POST(context) }
}

describe('POST /api/auth/refresh', () => {
	afterEach(() => {
		setSystemTime()
	})

	describe('with the current refresh token', () => {
		it('rotates it and returns a new pair in the sign-in body', async () => {
			const { row, session } = await startApp()

			const answer = await refresh(session.refreshToken).response
			const body = await appSessionBody(answer)

			expect(answer.status).toBe(200)
			expect(answer.headers.get('Cache-Control')).toBe('no-store')
			expect(body.refreshToken).not.toBe(session.refreshToken)
			expect(body.session.id).toBe(session.sessionId)
			expect(body.user.id).toBe(row.id)

			expect(await tokenService.verifyAccess(body.accessToken)).toEqual({
				sub: row.id,
				sid: session.sessionId,
			})
		})

		it('sets no cookie', async () => {
			const { session } = await startApp()
			const { context, response } = refresh(session.refreshToken)

			const answer = await response

			expect(answer.status).toBe(200)
			expect(answer.headers.has('Set-Cookie')).toBe(false)
			expect([...context.cookies.headers()]).toEqual([])
		})
	})

	describe('with a token the client already used', () => {
		it('re-delivers the same successor inside the 30 s window', async () => {
			const { session } = await startApp()
			const first = await appSessionBody(await refresh(session.refreshToken).response)

			const replay = await refresh(session.refreshToken).response
			const body = await appSessionBody(replay)

			expect(replay.status).toBe(200)
			expect(body.refreshToken).toBe(first.refreshToken)
		})

		it('answers 401 INVALID_REFRESH_TOKEN and revokes the session after the window', async () => {
			const { session } = await startApp()
			const first = await appSessionBody(await refresh(session.refreshToken).response)
			setSystemTime(new Date(Date.now() + 40_000))

			const replay = await refresh(session.refreshToken).response

			expect(replay.status).toBe(401)
			expect(await errorBody(replay)).toMatchObject({ error: { code: 'INVALID_REFRESH_TOKEN' } })

			const successor = await refresh(first.refreshToken).response

			expect(successor.status).toBe(401)
		})
	})

	describe('with an unusable token', () => {
		it('answers 401 INVALID_REFRESH_TOKEN for an unknown token', async () => {
			const answer = await refresh('not-a-token').response

			expect(answer.status).toBe(401)
			expect(await errorBody(answer)).toMatchObject({ error: { code: 'INVALID_REFRESH_TOKEN' } })
			expect(answer.headers.has('Set-Cookie')).toBe(false)
		})

		it('answers the same body for a revoked session', async () => {
			const { session } = await startApp()
			tokenService.revokeSession(session.sessionId)

			const answer = await refresh(session.refreshToken).response

			expect(answer.status).toBe(401)
			expect(await errorBody(answer)).toMatchObject({ error: { code: 'INVALID_REFRESH_TOKEN' } })
		})

		it('answers 400 for a body without a refresh token', async () => {
			const context = apiContextStub(
				new Request('http://localhost/api/auth/refresh', { method: 'POST', body: '{}' }),
			)

			// oxlint-disable-next-line eslint/new-cap
			const answer = await POST(context)

			expect(answer.status).toBe(400)
		})
	})

	describe('under its per-IP limit', () => {
		it('answers 429 with Retry-After once the bucket is spent', async () => {
			const address = '198.51.100.201'

			for (let call = 0; call < LIMITS.refresh.capacity; call += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- the limiter counts calls in order
				await refresh('not-a-token', address).response
			}

			const answer = await refresh('not-a-token', address).response

			expect(answer.status).toBe(429)
			expect(Number(answer.headers.get('Retry-After'))).toBeGreaterThan(0)
		})
	})
})
