import { beforeAll, describe, expect, it } from 'bun:test'

import { openAppSession } from '#/server/auth/session'
import { db } from '#/server/db'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'
import { loadMiddleware, mockMiddlewareModules } from '#tests/setup/middleware'

/** What the middleware answers a request no route matches: Astro hands it the not-found page. */
async function unmatched(path: string, method = 'GET', headers: HeadersInit = {}) {
	const { onRequest } = await loadMiddleware()

	const ctx = apiContextStub(new Request(`http://localhost${path}`, { method, headers }), {
		routePattern: '/404',
	})

	const answer = await onRequest(ctx, async () => {
		const page = await Promise.resolve(
			new Response('<html>', { status: 404, headers: { 'Content-Type': 'text/html' } }),
		)

		return page
	})

	if (!(answer instanceof Response)) {
		throw new TypeError('The middleware returned no response')
	}

	return { status: answer.status, body: await answer.text() }
}

/* The default database is shared by every spec file that loads the middleware, so the name is unique. */
async function signedIn() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	const aliceUser = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })
	const session = await openAppSession(aliceUser.id, null, { client: 'ios' })

	return { Authorization: `Bearer ${session.accessToken}` }
}

describe('middleware for a path the native API does not have', () => {
	beforeAll(mockMiddlewareModules)

	it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])(
		'answers a signed-in %s with the 404 envelope',
		async (method) => {
			expect(await unmatched('/api/nope', method, await signedIn())).toEqual({
				status: 404,
				body: '{"error":{"code":"NOT_FOUND","message":"Not found"}}',
			})
		},
	)

	it('answers 401 before 404 on a private instance', async () => {
		expect(await unmatched('/api/nope')).toEqual({
			status: 401,
			body: '{"error":{"code":"UNAUTHENTICATED","message":"Sign in to continue"}}',
		})
	})

	it('answers 401 before 404 for a token that failed', async () => {
		expect(await unmatched('/api/nope', 'GET', { Authorization: 'Bearer not-a-token' })).toEqual({
			status: 401,
			body: '{"error":{"code":"UNAUTHENTICATED","message":"Sign in to continue"}}',
		})
	})

	it('answers 403 before 404 for a cross-site write', async () => {
		expect(await unmatched('/api/nope', 'POST', { Origin: 'https://evil.example' })).toEqual({
			status: 403,
			body: '{"error":{"code":"CSRF","message":"Cross-origin request rejected"}}',
		})
	})
})
