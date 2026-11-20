import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import type { APIContext } from 'astro'
import { defineMiddleware } from 'astro/middleware'

import { openAppSession, startSession } from '#/server/auth/session'
import { db } from '#/server/db'
import * as policy from '#/server/policy'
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

describe('middleware bearer authentication on the player routes', () => {
	beforeAll(async () => {
		await mock.module('astro:middleware', () => ({ defineMiddleware }))

		await mock.module('./jobs', () => ({}))

		await mock.module('./server/jobs', () => ({}))
	})

	describe('on the player routes', () => {
		const PLAYER = '/player/dQw4w9WgXcQ'

		const STORYBOARD = `${PLAYER}/storyboard/0`

		it('signs in a valid token without reading or setting a cookie', async () => {
			const { row, session, bearer } = await appUser()
			const ctx = context(STORYBOARD, { headers: bearer })

			const response = await serve(ctx)

			expect(response.status).toBe(200)
			expect(ctx.locals).toMatchObject({
				user: { id: row.id },
				sessionId: session.sessionId,
				credential: 'bearer',
			})

			expect(response.headers.has('Set-Cookie')).toBe(false)
			expect([...ctx.cookies.headers()]).toEqual([])
		})

		it('answers a rejected token with 401 JSON and invalid_token', async () => {
			const ctx = context(STORYBOARD, { headers: { Authorization: 'Bearer junk' } })

			const response = await serve(ctx)

			expect(ctx.locals.user).toBeNull()
			expect(response.status).toBe(401)
			expect(response.headers.get('Content-Type')).toStartWith('application/json')

			expect(response.headers.get('WWW-Authenticate')).toBe(
				'Bearer realm="sousvide", error="invalid_token"',
			)

			expect(await response.json()).toEqual({
				error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' },
			})
		})

		it('challenges an anonymous request without naming an error', async () => {
			const response = await serve(context(STORYBOARD))

			expect(response.status).toBe(401)
			expect(response.headers.get('WWW-Authenticate')).toBe('Bearer realm="sousvide"')
		})

		describe('on a public instance', () => {
			const spies: { mockRestore: () => void }[] = []

			beforeEach(() => {
				spies.push(spyOn(policy, 'isPublicMode').mockReturnValue(true))
			})

			afterEach(() => {
				for (const spy of spies.splice(0)) {
					spy.mockRestore()
				}
			})

			it('adds invalid_token to the 401 the route gives a rejected token', async () => {
				const ctx = context(STORYBOARD, { headers: { Authorization: 'Bearer junk' } })

				// The rejected caller ends up anonymous and passes the middleware; the route's ticket gate answers 401.
				const response = await serve(
					ctx,
					Response.json({ error: 'unauthenticated' }, { status: 401 }),
				)

				expect(ctx.locals.user).toBeNull()
				expect(response.status).toBe(401)
				expect(response.headers.get('WWW-Authenticate')).toBe(
					'Bearer realm="sousvide", error="invalid_token"',
				)
			})
		})

		it('lets a bearer POST to the SABR route through without an Origin', async () => {
			const { bearer } = await appUser()

			const response = await serve(context(`${PLAYER}/sabr`, { method: 'POST', headers: bearer }))

			expect(response.status).toBe(200)
		})

		it('still rejects a cookie POST to the SABR route without an Origin', async () => {
			const { row } = await appUser()
			const ctx = context(`${PLAYER}/sabr`, { method: 'POST' })
			await startSession(ctx.cookies, row.id, null)

			const response = await serve(ctx)

			expect(response.status).toBe(403)
		})

		it('leaves the signed AirPlay path open to an anonymous caller, with no challenge', async () => {
			const response = await serve(
				context(`${PLAYER}/airplay/1700000000/${'a'.repeat(43)}/master.m3u8`),
			)

			expect(response.status).toBe(200)
			expect(response.headers.has('WWW-Authenticate')).toBe(false)
		})
	})
})
