import { beforeAll, describe, expect, it, mock } from 'bun:test'

import type { APIContext } from 'astro'
import { defineMiddleware } from 'astro/middleware'

import { apiContextStub } from '#tests/setup/astro'

import type * as middleware from './middleware'

/* Lives apart from middleware.spec.ts only to keep that file under the line cap. */
function context(path: string, method = 'GET'): APIContext {
	return apiContextStub(new Request(`http://localhost${path}`, { method }), { routePattern: path })
}

describe('middleware Invidious compatibility', () => {
	let onRequest: typeof middleware.onRequest

	beforeAll(async () => {
		await mock.module('astro:middleware', () => ({ defineMiddleware }))
		await mock.module('./jobs', () => ({}))
		await mock.module('./server/jobs', () => ({}))
		const previousLifecycle = globalThis.sousvideLifecycle
		// oxlint-disable-next-line eslint/no-empty-function
		globalThis.sousvideLifecycle ??= { draining: false, inFlight: 0, shutdown: async () => {} }
		;({ onRequest } = await import('./middleware'))
		globalThis.sousvideLifecycle = previousLifecycle
	})

	it.each(['GET', 'POST', 'DELETE', 'PATCH', 'OPTIONS'])(
		'disabled Invidious API returns JSON 404 before CSRF or session work for %s',
		async (method) => {
			const ctx = context('/api/v1/config', method)
			const next = mock(async () => new Response(await Promise.resolve('must not run')))
			const response = await onRequest(ctx, next)
			expect(response?.status).toBe(404)
			expect(await response?.json()).toEqual({ error: 'Not found' })
			expect(response?.headers.get('Access-Control-Allow-Origin')).toBe('*')
			expect(next).not.toHaveBeenCalled()
		},
	)

	it('marks a refusal the middleware answers itself no-store under auth/, and only there', async () => {
		const next = mock(async () => new Response(await Promise.resolve('must not run')))
		const personal = await onRequest(context('/api/v1/auth/feed'), next)
		const shared = await onRequest(context('/api/v1/config'), next)

		expect([
			personal?.status,
			personal?.headers.get('Cache-Control'),
			shared?.headers.get('Cache-Control'),
		]).toEqual([404, 'no-store', null])
	})

	it.each([
		'/videoplayback',
		'/vi/wjZofJX0v4M/default.jpg',
		'/ggpht/avatar',
		'/sb/i/wjZofJX0v4M/M0.jpg',
		'/api/manifest/dash/id/wjZofJX0v4M/123/signature',
		'/api/manifest/hls_variant/wjZofJX0v4M/123/signature/encoded/index.m3u8',
	])('keeps CORP off compatible media: %s', async (path) => {
		const response = await onRequest(context(path), async () => {
			await Promise.resolve()

			return new Response('media')
		})

		expect(response?.headers.has('Cross-Origin-Resource-Policy')).toBe(false)
	})
})
