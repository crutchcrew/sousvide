import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import type { APIContext } from 'astro'

import { userFactory } from '#tests/factories/user'
import { BURST, contextOf, HOME, OFFICE, ownLimit, statuses } from '#tests/setup/route-callers'

import { route } from './http'
import { invidiousRoute } from './invidious/http'
import type { RouteOptions } from './route-options'

function ok(): Response {
	return Response.json({ ok: true })
}

/** An Invidious route as the runtime calls it: the API enabled or not, on a public or a private instance. */
function invidious(
	options: RouteOptions & { access: 'open' | 'instance' },
	instance: { enabled: boolean; public: boolean },
): (ctx: APIContext) => Promise<Response> {
	const run = invidiousRoute(options, ok)

	return async (ctx) => {
		const response = await run(ctx, instance.enabled, instance.public)

		return response
	}
}

const PUBLIC = { enabled: true, public: true }

/*
 * What each wrapper does around the options the three share: who a signed-out caller is, and the
 * access check that runs before the limit.
 */
describe('route options and access', () => {
	const aliceUser = userFactory.build()

	describe('route.public', () => {
		it('counts a signed-out caller by address under subject user', async () => {
			const run = route.public(ok, { limit: ownLimit() })

			expect({
				home: await statuses(run, { user: null, address: HOME }),
				office: await statuses(run, { user: null, address: OFFICE }, 1),
			}).toEqual({ home: [200, 200, 200, 429], office: [200] })
		})

		it('reads no client address for a signed-in caller under subject user', async () => {
			const run = route.public(ok, { limit: ownLimit() })

			const response = await run({
				request: new Request('http://localhost/api/thing'),
				params: {},
				locals: { user: aliceUser },
			})

			expect(response.status).toBe(200)
		})
	})

	describe('route.authorized', () => {
		it('answers 401 before the limit, so a signed-out caller spends nothing', async () => {
			const run = route.authorized('user', ok, { limit: ownLimit('ip'), noStore: true })
			const refused = await run(contextOf(null))

			expect({
				signedOut: await statuses(run, { user: null }),
				cacheControl: refused.headers.get('Cache-Control'),
				signedIn: await statuses(run, { user: aliceUser }, BURST),
			}).toEqual({
				signedOut: [401, 401, 401, 401],
				cacheControl: 'no-store',
				signedIn: [200, 200, 200],
			})
		})

		it('answers 403 before the limit for a non-admin on an admin route', async () => {
			const adminUser = userFactory.build({ role: 'admin' })
			const run = route.authorized('admin', ok, { limit: ownLimit('ip') })

			expect({
				user: await statuses(run, { user: aliceUser }),
				admin: await statuses(run, { user: adminUser }, BURST),
			}).toEqual({ user: [403, 403, 403, 403], admin: [200, 200, 200] })
		})
	})

	describe('invidiousRoute', () => {
		it('counts a signed-out caller by address under subject user', async () => {
			const run = invidious({ access: 'open', limit: ownLimit() }, PUBLIC)

			expect({
				home: await statuses(run, { user: null, address: HOME }),
				office: await statuses(run, { user: null, address: OFFICE }, 1),
			}).toEqual({ home: [200, 200, 200, 429], office: [200] })
		})

		it('refuses a signed-out caller on a private instance before the limit', async () => {
			const run = invidious(
				{ access: 'instance', limit: ownLimit('ip'), noStore: true },
				{ enabled: true, public: false },
			)

			const refused = await run(contextOf(null))

			expect({
				signedOut: await statuses(run, { user: null }),
				cacheControl: refused.headers.get('Cache-Control'),
				signedIn: await statuses(run, { user: aliceUser }, BURST),
			}).toEqual({
				signedOut: [403, 403, 403, 403],
				cacheControl: 'no-store',
				signedIn: [200, 200, 200],
			})
		})

		it('answers 404 while the API is disabled, without spending the limit', async () => {
			const options = { access: 'open', limit: ownLimit(), noStore: true } as const
			const disabled = invidious(options, { enabled: false, public: true })
			const refused = await disabled(contextOf(aliceUser))

			expect({
				disabled: await statuses(disabled, { user: aliceUser }),
				cacheControl: refused.headers.get('Cache-Control'),
				enabled: await statuses(invidious(options, PUBLIC), { user: aliceUser }, BURST),
			}).toEqual({
				disabled: [404, 404, 404, 404],
				cacheControl: 'no-store',
				enabled: [200, 200, 200],
			})
		})

		it('keeps CORS on a no-store response and on the 429', async () => {
			const run = invidious({ access: 'open', limit: ownLimit(), noStore: true }, PUBLIC)
			const first = await run(contextOf(aliceUser))

			await statuses(run, { user: aliceUser }, BURST - 1)

			const refused = await run(contextOf(aliceUser))

			expect({
				first: first.headers.get('Access-Control-Allow-Origin'),
				refusedStatus: refused.status,
				refused: refused.headers.get('Access-Control-Allow-Origin'),
			}).toEqual({ first: '*', refusedStatus: 429, refused: '*' })
		})
	})

	describe('a limit keyed by IP on a context without a client address', () => {
		let logged: Mock<typeof invariant.error>

		beforeEach(() => {
			logged = spyOn(invariant, 'error').mockImplementation(() => {
				/* Silence the expected error. */
			})
		})

		afterEach(() => {
			logged.mockRestore()
		})

		it('answers 500 on a native route', async () => {
			const run = route.public(ok, { limit: ownLimit('ip') })

			const response = await run({
				request: new Request('http://localhost/api/thing'),
				params: {},
				locals: { user: aliceUser },
			})

			expect({ status: response.status, logged: logged.mock.calls.length }).toEqual({
				status: 500,
				logged: 1,
			})
		})

		it('answers 500 on an Invidious route', async () => {
			const run = invidiousRoute({ access: 'open', limit: ownLimit('ip') }, ok)
			const response = await run({ locals: { user: aliceUser } }, true, true)

			expect({ status: response.status, logged: logged.mock.calls.length }).toEqual({
				status: 500,
				logged: 1,
			})
		})
	})
})
