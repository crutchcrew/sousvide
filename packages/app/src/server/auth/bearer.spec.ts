import { describe, expect, it } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'

import { db } from '../db'
import { bearerCsrfExempt, bearerToken, carriesBearer, isBearerPath, resolveBearer } from './bearer'
import { openAppSession } from './session'
import { tokenService } from './token-service'

function request(headers: Record<string, string> = {}, method = 'GET', path = '/api/playlists') {
	return new Request(`http://localhost${path}`, { method, headers })
}

describe('bearer', () => {
	describe('isBearerPath', () => {
		it.each([
			'/api/playlists',
			'/api/auth/sessions',
			'/api/watch/abc',
			'/img/x',
			'/avatars/y',
			'/player/abc/po-token',
			'/player/abc/sabr',
			'/player/proxy/videoplayback',
			'/api/imports/status',
			'/api/imports/preview',
			'/api/imports/takeout',
		])('accepts %s', (path) => {
			expect(isBearerPath(path)).toBe(true)
		})

		it.each([
			'/',
			'/feed/subscriptions',
			'/partials/x',
			'/watch',
			'/api/v1',
			'/api/v1/videos/abc',
			'/login',
			'/account/settings',
			'/signout',
		])('rejects %s', (path) => {
			expect(isBearerPath(path)).toBe(false)
		})
	})

	describe('bearerToken', () => {
		it('reads the token of a Bearer header, whatever its case', () => {
			expect(bearerToken(request({ Authorization: 'Bearer abc.def' }))).toBe('abc.def')
			expect(bearerToken(request({ Authorization: 'bearer abc' }))).toBe('abc')
		})

		it('reports an empty token for a bare scheme', () => {
			expect(bearerToken(request({ Authorization: 'Bearer' }))).toBe('')
		})

		it('is null without a header or for another scheme', () => {
			expect(bearerToken(request())).toBeNull()
			expect(bearerToken(request({ Authorization: 'Basic dTpw' }))).toBeNull()
		})
	})

	describe('carriesBearer', () => {
		it('is false for a bearer on a page', () => {
			expect(carriesBearer(request({ Authorization: 'Bearer x' }), '/feed/subscriptions')).toBe(
				false,
			)
		})
	})

	describe('resolveBearer', () => {
		it('resolves the user and session of a valid access token', async () => {
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
			const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })
			const session = await openAppSession(row.id, null, { client: 'ios' })

			const resolved = await resolveBearer(
				request({ Authorization: `Bearer ${session.accessToken}` }),
			)

			expect(resolved).toMatchObject({ user: { id: row.id }, sessionId: session.sessionId })
		})

		it('is invalid for a garbage token, an empty one and a revoked session', async () => {
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
			const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })
			const session = await openAppSession(row.id, null, { client: 'ios' })
			tokenService.revokeSession(session.sessionId)

			expect(await resolveBearer(request({ Authorization: 'Bearer junk' }))).toBe('invalid')
			expect(await resolveBearer(request({ Authorization: 'Bearer' }))).toBe('invalid')

			expect(await resolveBearer(request({ Authorization: `Bearer ${session.accessToken}` }))).toBe(
				'invalid',
			)
		})

		it('is null without an Authorization header', async () => {
			expect(await resolveBearer(request())).toBeNull()
		})
	})

	describe('bearerCsrfExempt', () => {
		it('exempts a bearer request on the native API', () => {
			expect(
				bearerCsrfExempt(
					request({ Authorization: 'Bearer x' }, 'PUT'),
					'/api/playlists/WL/videos/abc',
				),
			).toBe(true)
		})

		it('does not exempt a bearer header on a page or the Invidious API', () => {
			const put = request({ Authorization: 'Bearer x' }, 'POST')

			expect(bearerCsrfExempt(put, '/account/settings')).toBe(false)
			expect(bearerCsrfExempt(put, '/api/v1/auth/tokens')).toBe(false)
		})

		it.each([
			'/api/auth/sessions',
			'/api/auth/refresh',
			'/api/auth/register',
			'/api/auth/pairings',
			'/api/auth/pairings/token',
		])('exempts a POST to %s without browser headers', (path) => {
			expect(bearerCsrfExempt(request({}, 'POST', path), path)).toBe(true)
		})

		it.each<Record<string, string>>([
			{ Origin: 'https://evil.example' },
			{ 'Sec-Fetch-Site': 'cross-site' },
		])('does not exempt a sign-in POST that carries %j', (headers) => {
			expect(
				bearerCsrfExempt(request(headers, 'POST', '/api/auth/sessions'), '/api/auth/sessions'),
			).toBe(false)
		})

		it('does not exempt a cookie approval of a pairing', () => {
			const path = '/api/auth/pairings/KDBW-TXRM'

			expect(bearerCsrfExempt(request({}, 'PATCH', path), path)).toBe(false)
		})

		it('does not exempt a cookie write', () => {
			expect(bearerCsrfExempt(request({}, 'PUT'), '/api/playlists/WL/videos/abc')).toBe(false)
		})
	})
})
