import { beforeAll, describe, expect, it, mock } from 'bun:test'

import type { APIContext } from 'astro'
import { defineMiddleware } from 'astro/middleware'

import { openAppSession, startSession } from '#/server/auth/session'
import { tokenService } from '#/server/auth/token-service'
import { db } from '#/server/db'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import type * as middleware from './middleware'

async function loadMiddleware(): Promise<typeof middleware> {
	// Suppress process signal registration while importing the real request lifecycle.
	const previousLifecycle = globalThis.sousvideLifecycle

	globalThis.sousvideLifecycle ??= {
		draining: false,
		inFlight: 0,
		shutdown: async () => {
			await Promise.resolve()
		},
	}

	const loaded = await import('./middleware')

	globalThis.sousvideLifecycle = previousLifecycle

	return loaded
}

async function serve(ctx: APIContext, response = new Response('{}')): Promise<Response> {
	const { onRequest } = await loadMiddleware()

	const answer = await onRequest(ctx, async () => {
		const ready = await Promise.resolve(response)

		return ready
	})

	if (!(answer instanceof Response)) {
		throw new TypeError('The middleware returned no response')
	}

	return answer
}

function context(
	path: string,
	{ method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {},
): APIContext {
	return apiContextStub(new Request(`http://localhost${path}`, { method, headers }), {
		routePattern: path,
	})
}

async function appUser() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })
	const session = await openAppSession(row.id, null, { client: 'ios' })

	return { row, session, bearer: { Authorization: `Bearer ${session.accessToken}` } }
}

describe('middleware bearer authentication', () => {
	beforeAll(async () => {
		await mock.module('astro:middleware', () => ({ defineMiddleware }))

		await mock.module('./jobs', () => ({}))

		await mock.module('./server/jobs', () => ({}))
	})

	describe('on the native API', () => {
		it('signs in the user of a valid token on GET /api/playlists', async () => {
			const { row, session, bearer } = await appUser()
			const ctx = context('/api/playlists', { headers: bearer })

			const response = await serve(ctx)

			expect(response.status).toBe(200)
			expect(ctx.locals).toMatchObject({
				user: { id: row.id },
				sessionId: session.sessionId,
				credential: 'bearer',
			})
		})

		it('never sets a cookie on a bearer request', async () => {
			const { bearer } = await appUser()
			const ctx = context('/api/playlists', { headers: bearer })

			const response = await serve(ctx)

			expect(response.headers.has('Set-Cookie')).toBe(false)
			expect([...ctx.cookies.headers()]).toEqual([])
		})

		it('does not fall back to the cookie session when the token is invalid', async () => {
			const { row } = await appUser()
			const cookieCtx = context('/api/playlists')
			await startSession(cookieCtx.cookies, row.id, null)

			const cookie = [...cookieCtx.cookies.headers()]
				.map((header) => header.split(';')[0])
				.join('; ')

			const ctx = context('/api/playlists', {
				headers: { Cookie: cookie, Authorization: 'Bearer junk' },
			})

			await serve(ctx)

			expect(ctx.locals).toMatchObject({ user: null, credential: null })
		})

		it('answers 401 JSON with invalid_token when a rejected token meets a private instance', async () => {
			const ctx = context('/api/watch/x', { headers: { Authorization: 'Bearer junk' } })

			const response = await serve(ctx)

			expect(response.status).toBe(401)
			expect(response.headers.get('WWW-Authenticate')).toBe(
				'Bearer realm="sousvide", error="invalid_token"',
			)
			expect(response.headers.get('Cache-Control')).toBe('no-store')

			expect(await response.json()).toEqual({
				error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' },
			})
		})

		it('rejects the token of a revoked session', async () => {
			const { session, bearer } = await appUser()
			tokenService.revokeSession(session.sessionId)

			const response = await serve(context('/api/watch/x', { headers: bearer }))

			expect(response.status).toBe(401)
			expect(response.headers.get('WWW-Authenticate')).toContain('invalid_token')
		})

		it('challenges an anonymous request without naming an error', async () => {
			const response = await serve(context('/api/watch/x'))

			expect(response.status).toBe(401)
			expect(response.headers.get('WWW-Authenticate')).toBe('Bearer realm="sousvide"')
		})

		it('adds a plain challenge to a 401 the route gives a signed-in caller', async () => {
			const { bearer } = await appUser()

			const unauthorized = Response.json(
				{ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' } },
				{ status: 401 },
			)

			const response = await serve(context('/api/playlists', { headers: bearer }), unauthorized)

			expect(response.headers.get('WWW-Authenticate')).toBe('Bearer realm="sousvide"')
		})

		it('keeps the sign-in endpoints open to an anonymous caller', async () => {
			const response = await serve(
				context('/api/auth/sessions', { method: 'POST' }),
				new Response('{}', { status: 201 }),
			)

			expect(response.status).toBe(201)
		})
	})

	describe('on the import routes', () => {
		it('signs in the user of a valid token and lets a POST without an Origin through', async () => {
			const { row, bearer } = await appUser()
			const ctx = context('/api/imports/preview', { method: 'POST', headers: bearer })

			const response = await serve(ctx)

			expect(response.status).toBe(200)
			expect(ctx.locals).toMatchObject({ user: { id: row.id }, credential: 'bearer' })
		})

		it('still rejects a cookie POST without an Origin', async () => {
			const { row } = await appUser()
			const ctx = context('/api/imports/preview', { method: 'POST' })
			await startSession(ctx.cookies, row.id, null)

			const response = await serve(ctx)

			expect(response.status).toBe(403)
		})

		it('challenges an anonymous request with 401 JSON', async () => {
			const response = await serve(context('/api/imports/status'))

			expect(response.status).toBe(401)
			expect(response.headers.get('WWW-Authenticate')).toBe('Bearer realm="sousvide"')
		})

		it('keeps the other account pages cookie-only', async () => {
			const { bearer } = await appUser()
			const ctx = context('/account/settings', { headers: bearer })

			const response = await serve(ctx)

			expect(response.status).toBe(302)
			expect(ctx.locals.user).toBeNull()
		})
	})

	describe('outside the native API', () => {
		it('ignores a valid bearer on a page, which redirects to sign-in', async () => {
			const { bearer } = await appUser()
			const ctx = context('/feed/subscriptions', { headers: bearer })

			const response = await serve(ctx)

			expect(response.status).toBe(302)
			expect(response.headers.get('Location')).toStartWith('/signin')
			expect(ctx.locals.user).toBeNull()
		})
	})

	describe('cross-site request check', () => {
		it('lets a bearer PUT through without an Origin', async () => {
			const { bearer } = await appUser()

			const response = await serve(
				context('/api/playlists/WL/videos/abc', { method: 'PUT', headers: bearer }),
			)

			expect(response.status).toBe(200)
		})

		it('still rejects a cookie PUT without an Origin', async () => {
			const { row } = await appUser()
			const ctx = context('/api/playlists/WL/videos/abc', { method: 'PUT' })
			await startSession(ctx.cookies, row.id, null)

			const response = await serve(ctx)

			expect(response.status).toBe(403)
		})

		it.each(['/api/auth/sessions', '/api/auth/refresh', '/api/auth/register'])(
			'lets a POST to %s through without browser headers',
			async (path) => {
				const response = await serve(context(path, { method: 'POST' }))

				expect(response.status).toBe(200)
			},
		)

		it('rejects a sign-in POST that carries a foreign Origin', async () => {
			const response = await serve(
				context('/api/auth/sessions', {
					method: 'POST',
					headers: { Origin: 'https://evil.example' },
				}),
			)

			expect(response.status).toBe(403)
		})
	})
})
