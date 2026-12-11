import { describe, expect, it } from 'bun:test'

import type { APIContext } from 'astro'

import { userFactory } from '#tests/factories/user'
import {
	BURST,
	contextOf,
	HOME,
	LIMITED_RULE,
	OFFICE,
	ownLimit,
	statuses,
} from '#tests/setup/route-callers'

import { HttpError, route } from './http'
import { invidiousRoute } from './invidious/http'
import { checkLimits } from './limits'
import type { RouteOptions } from './route-options'

type Handler = (ctx: APIContext) => Response | Promise<Response>

type Wrapped = (ctx: APIContext) => Promise<Response>

/* The three wrappers take the same options; each spec below runs against all of them. */
const wrappers = [
	{
		name: 'route.public',
		wrap: (options: RouteOptions, handler: Handler): Wrapped => route.public(handler, options),
		refusal: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later' } },
	},
	{
		name: 'route.authorized',
		wrap: (options: RouteOptions, handler: Handler): Wrapped =>
			route.authorized('user', handler, options),
		refusal: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later' } },
	},
	{
		name: 'invidiousRoute',
		wrap: (options: RouteOptions, handler: Handler): Wrapped => {
			const run = invidiousRoute({ access: 'open', ...options }, handler)

			return async (ctx) => {
				const response = await run(ctx, true, true)

				return response
			}
		},
		refusal: { error: 'Too many requests. Try again later' },
	},
]

function ok(): Response {
	return Response.json({ ok: true })
}

describe('route options', () => {
	const aliceUser = userFactory.build()
	const bobUser = userFactory.build()

	describe.each(wrappers)('$name', ({ wrap, refusal }) => {
		describe('limit', () => {
			it('lets the burst through, then answers 429 with Retry-After without running the handler', async () => {
				let ran = 0

				const run = wrap({ limit: ownLimit() }, () => {
					ran += 1

					return ok()
				})

				expect(await statuses(run, { user: aliceUser })).toEqual([200, 200, 200, 429])

				const refused = await run(contextOf(aliceUser))

				expect({
					status: refused.status,
					retryAfter: /^[1-9]\d*$/u.test(refused.headers.get('Retry-After') ?? ''),
					body: await refused.json(),
					ran,
				}).toEqual({ status: 429, retryAfter: true, body: refusal, ran: BURST })
			})

			it('counts a signed-in caller by user under subject user, wherever they call from', async () => {
				const run = wrap({ limit: ownLimit() }, ok)

				await statuses(run, { user: aliceUser, address: HOME })

				expect({
					aliceElsewhere: await statuses(run, { user: aliceUser, address: OFFICE }, 1),
					bobAtTheSameAddress: await statuses(run, { user: bobUser, address: HOME }, 1),
				}).toEqual({ aliceElsewhere: [429], bobAtTheSameAddress: [200] })
			})

			it('counts by address under subject ip, whoever is signed in', async () => {
				const run = wrap({ limit: ownLimit('ip') }, ok)

				await statuses(run, { user: aliceUser, address: HOME })

				expect({
					bobAtTheSameAddress: await statuses(run, { user: bobUser, address: HOME }, 1),
					aliceElsewhere: await statuses(run, { user: aliceUser, address: OFFICE }, 1),
				}).toEqual({ bobAtTheSameAddress: [429], aliceElsewhere: [200] })
			})

			it('counts against the address and the user under subject both', async () => {
				const run = wrap({ limit: ownLimit('both') }, ok)

				await statuses(run, { user: aliceUser, address: HOME })

				expect({
					bobAtTheSameAddress: await statuses(run, { user: bobUser, address: HOME }, 1),
					aliceElsewhere: await statuses(run, { user: aliceUser, address: OFFICE }, 1),
					bobElsewhere: await statuses(run, { user: bobUser, address: OFFICE }, 1),
				}).toEqual({ bobAtTheSameAddress: [429], aliceElsewhere: [429], bobElsewhere: [200] })
			})

			it('shares its bucket with a route that calls checkLimits on the same key', async () => {
				const limit = ownLimit()
				const subject = `user:${aliceUser.id}`

				for (let spent = 0; spent < BURST; spent += 1) {
					checkLimits([`${subject}:${limit.key}`, LIMITED_RULE, subject])
				}

				const run = wrap({ limit }, ok)

				expect(await statuses(run, { user: aliceUser }, 1)).toEqual([429])
			})

			it('names the bucket after the rule unless the route gives a key', async () => {
				/* A user of this spec's own: the rule's own bucket has no spec-only key to keep the runs apart. */
				const carolUser = userFactory.build()
				const subject = `user:${carolUser.id}`

				for (let spent = 0; spent < BURST; spent += 1) {
					checkLimits([`${subject}:register`, LIMITED_RULE, subject])
				}

				const byRuleName = wrap({ limit: { bucket: 'register', subject: 'user' } }, ok)
				const byOwnKey = wrap({ limit: ownLimit() }, ok)

				expect({
					ruleName: await statuses(byRuleName, { user: carolUser }, 1),
					ownKey: await statuses(byOwnKey, { user: carolUser }, 1),
				}).toEqual({ ruleName: [429], ownKey: [200] })
			})
		})

		describe('noStore', () => {
			it('marks a successful response and keeps its status, headers and body', async () => {
				const run = wrap({ noStore: true }, () =>
					Response.json({ ok: true }, { status: 201, headers: { Location: '/api/thing/1' } }),
				)

				const response = await run(contextOf(aliceUser))

				expect({
					status: response.status,
					cacheControl: response.headers.get('Cache-Control'),
					location: response.headers.get('Location'),
					body: await response.json(),
				}).toEqual({
					status: 201,
					cacheControl: 'no-store',
					location: '/api/thing/1',
					body: { ok: true },
				})
			})

			it('marks the error a handler throws', async () => {
				const run = wrap({ noStore: true }, () => {
					throw new HttpError(404, 'NOT_FOUND', 'No such thing')
				})

				const response = await run(contextOf(aliceUser))

				expect({
					status: response.status,
					cacheControl: response.headers.get('Cache-Control'),
				}).toEqual({ status: 404, cacheControl: 'no-store' })
			})

			it('marks the 429 of the declared limit', async () => {
				const run = wrap({ limit: ownLimit(), noStore: true }, ok)

				await statuses(run, { user: aliceUser }, BURST)

				const response = await run(contextOf(aliceUser))

				expect({
					status: response.status,
					cacheControl: response.headers.get('Cache-Control'),
				}).toEqual({ status: 429, cacheControl: 'no-store' })
			})

			it('replaces the Cache-Control a handler set', async () => {
				const run = wrap({ noStore: true }, () =>
					Response.json({}, { headers: { 'Cache-Control': 'public, max-age=60' } }),
				)

				const response = await run(contextOf(aliceUser))

				expect(response.headers.get('Cache-Control')).toBe('no-store')
			})

			it('marks a redirect, whose headers are immutable', async () => {
				const run = wrap({ noStore: true }, () => Response.redirect('http://localhost/next', 302))

				const response = await run(contextOf(aliceUser))

				expect({
					status: response.status,
					cacheControl: response.headers.get('Cache-Control'),
					location: response.headers.get('Location'),
				}).toEqual({ status: 302, cacheControl: 'no-store', location: 'http://localhost/next' })
			})
		})

		describe('without options', () => {
			it('spends no limit', async () => {
				expect(await statuses(wrap({}, ok), { user: aliceUser })).toEqual([200, 200, 200, 200])
			})

			it('leaves Cache-Control to the handler', async () => {
				const plain = await wrap({}, ok)(contextOf(aliceUser))

				const cached = await wrap({}, () =>
					Response.json({}, { headers: { 'Cache-Control': 'public, max-age=60' } }),
				)(contextOf(aliceUser))

				expect({
					plain: plain.headers.get('Cache-Control'),
					cached: cached.headers.get('Cache-Control'),
				}).toEqual({ plain: null, cached: 'public, max-age=60' })
			})
		})
	})
})
