import { file } from 'bun'
import { beforeAll, describe, expect, it, mock, spyOn } from 'bun:test'

import type { APIContext } from 'astro'
import { defineMiddleware } from 'astro/middleware'

import { startSession } from '#/server/auth/session'
import { db } from '#/server/db'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import type * as middleware from './middleware'

const SHORTCUT_URLS = ['/feed/subscriptions', '/feed/history', '/playlist?list=WL', '/search']

function context(request = new Request('http://localhost/healthz')): APIContext {
	return apiContextStub(request, { routePattern: '/healthz' })
}

function anonymous(path: string): APIContext {
	return context(new Request(`http://localhost${path}`))
}

/* The real middleware loads once the mocks are in place, without starting the background jobs. */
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

/** What the middleware answers `ctx` when the next handler produces `response`. */
async function serve(ctx: APIContext, response: Response): Promise<Response> {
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

/** What the middleware answers an anonymous request for `path`. */
async function respond(path: string): Promise<Response> {
	const response = await serve(anonymous(path), new Response('ok'))

	return response
}

describe('middleware', () => {
	/* The mocks must be in place before the real middleware is imported. */
	beforeAll(async () => {
		await mock.module('astro:middleware', () => ({ defineMiddleware }))

		await mock.module('./jobs', () => ({}))

		await mock.module('./server/jobs', () => ({}))
	})

	describe('middleware content security policy', () => {
		it.each(["default-src 'self'", "default-src 'self';", "default-src 'self'; ; \t"])(
			'appends the HTTPS directive without empty directives to %j',
			async (policy) => {
				const { upgradeInsecureRequests } = await loadMiddleware()

				expect(upgradeInsecureRequests(policy, true)).toBe(
					"default-src 'self'; upgrade-insecure-requests",
				)
			},
		)

		it.each([
			'upgrade-insecure-requests',
			"default-src 'self'; upgrade-insecure-requests;",
			"upgrade-insecure-requests; default-src 'self'",
		])('does not duplicate an existing HTTPS directive in %j', async (policy) => {
			const { upgradeInsecureRequests } = await loadMiddleware()

			expect(upgradeInsecureRequests(policy, true)).toBe(policy)
		})

		it('preserves the policy when HTTPS is off', async () => {
			const { upgradeInsecureRequests } = await loadMiddleware()

			expect(upgradeInsecureRequests("default-src 'self';", false)).toBe("default-src 'self';")
		})

		it('does not add a directive to an empty policy', async () => {
			const { upgradeInsecureRequests } = await loadMiddleware()

			expect(upgradeInsecureRequests('', true)).toBe('')
		})

		it('leaves HTML responses without a middleware policy', async () => {
			const response = await serve(
				context(),
				new Response('<html></html>', {
					headers: { 'Content-Type': 'text/html; charset=utf-8' },
				}),
			)

			expect(response.headers.has('Content-Security-Policy')).toBe(false)
		})

		it('does not set a policy on JSON responses', async () => {
			const response = await serve(
				context(),
				new Response('{}', {
					headers: { 'Content-Type': 'application/json' },
				}),
			)

			expect(response.headers.has('Content-Security-Policy')).toBe(false)
		})

		it('preserves an existing policy', async () => {
			const response = await serve(
				context(),
				new Response('{}', {
					headers: {
						'Content-Type': 'application/json',
						'Content-Security-Policy': "default-src 'none'",
					},
				}),
			)

			expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'none'")
		})

		it('does not set a policy on CSRF rejections', async () => {
			const { onRequest } = await loadMiddleware()

			const next = mock(async () => {
				const ready = await Promise.resolve(new Response('{}'))

				return ready
			})

			const response = await onRequest(
				context(
					new Request('http://localhost/healthz', {
						method: 'POST',
						headers: { Origin: 'https://other.example' },
					}),
				),
				next,
			)

			expect(response?.status).toBe(403)
			expect(response?.headers.has('Content-Security-Policy')).toBe(false)
			expect(next).not.toHaveBeenCalled()
		})
	})

	describe('middleware private access', () => {
		it('redirects anonymous page requests to sign-in with the return path', async () => {
			const response = await respond('/watch?v=x')
			expect(response.status).toBe(302)
			expect(response.headers.get('Location')).toBe('/signin?next=%2Fwatch%3Fv%3Dx')
		})

		it('has the app shortcuts in the manifest', async () => {
			const manifest: unknown = await file(
				new URL('../public/manifest.webmanifest', import.meta.url),
			).json()

			expect(manifest).toMatchObject({ shortcuts: SHORTCUT_URLS.map((url) => ({ url })) })
		})

		it.each(SHORTCUT_URLS)('sends the app shortcut %s through sign-in and back', async (url) => {
			const response = await respond(url)
			expect(response.headers.get('Location')).toBe(`/signin?next=${encodeURIComponent(url)}`)
		})

		it.each([
			'/api/watch/x',
			'/player/proxy/a',
			'/img/a/b.jpg',
			'/api/imports/status',
			'/partials/home-feed',
		])('answers anonymous %s with 401', async (path) => {
			const response = await respond(path)
			expect(response.status).toBe(401)
		})

		it.each([
			'/signin',
			'/signup',
			'/signout',
			'/_astro/a.js',
			'/healthz',
			'/readyz',
			'/manifest.webmanifest',
			'/apple-touch-icon.png',
			'/icon-192.png',
			'/icon-512.png',
			'/icon-maskable-512.png',
			'/social-preview.png',
		])('lets anonymous %s through', async (path) => {
			const response = await respond(path)
			expect(response.status).toBe(200)
		})
	})

	describe('middleware closed connections', () => {
		it('runs no route for a request whose client reset the connection', async () => {
			const ctx = context(new Request('http://localhost/healthz', { signal: AbortSignal.abort() }))
			Object.defineProperty(ctx, 'clientAddress', {
				get() {
					throw Object.assign(new Error('gone'), { name: 'ClientAddressNotAvailable' })
				},
			})

			const next = mock(async () => {
				const routed = await Promise.resolve(new Response('ok'))

				return routed
			})

			const { onRequest } = await loadMiddleware()
			const response = await onRequest(ctx, next)

			expect({ status: response?.status, routed: next.mock.calls.length }).toEqual({
				status: 499,
				routed: 0,
			})
		})
	})

	describe('middleware appearance cookie sync', () => {
		it.each(
			(
				[
					['/account', 'GET', 'text/html', 'text/html', true],
					['/account', 'POST', 'text/html', 'text/html', false],
					['/account', 'HEAD', 'text/html', 'text/html', false],
					['/account', 'GET', 'application/json', 'text/html', false],
					['/account', 'GET', 'text/html, application/json', 'text/html', false],
					['/account', 'GET', '*/*', 'text/html', false],
					['/account', 'GET', 'text/html', 'application/json', false],
					['/api/account/preferences', 'GET', 'text/html', 'text/html', false],
					['/player/proxy/a', 'GET', 'text/html', 'text/html', false],
					['/img/a.jpg', 'GET', 'text/html', 'text/html', false],
					['/avatars/a', 'GET', 'text/html', 'text/html', false],
					['/_astro/a.js', 'GET', 'text/html', 'text/html', false],
					['/_server-islands/a', 'GET', 'text/html', 'text/html', false],
					['/partials/home-feed', 'GET', 'text/html', 'text/html', false],
				] as const
			).map(([path, method, accept, contentType, sync]) => ({
				path,
				method,
				accept,
				contentType,
				sync,
			})),
		)(
			'$path $method Accept: $accept response: $contentType sync: $sync',
			async ({ path, method, accept, contentType, sync }) => {
				const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
				const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })

				const ctx = context(
					new Request(`http://localhost${path}`, {
						method,
						headers: { Accept: accept, Origin: 'http://localhost' },
					}),
				)

				const set = spyOn(ctx.cookies, 'set')

				await startSession(ctx.cookies, row.id, null)
				set.mockClear()

				await serve(ctx, new Response(null, { headers: { 'Content-Type': contentType } }))

				expect(set.mock.calls.filter(([name]) => name.startsWith('sousvide:'))).toHaveLength(
					sync ? 1 : 0,
				)
			},
		)
	})
})
