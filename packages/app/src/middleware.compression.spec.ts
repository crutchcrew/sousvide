import { beforeAll, describe, expect, it, mock } from 'bun:test'

import type { APIContext } from 'astro'
import { defineMiddleware } from 'astro/middleware'

import { apiContextStub } from '#tests/setup/astro'

import type * as middleware from './middleware'

const HTML = '<p>feed</p>'.repeat(200)

/* Prerendered, so the private-instance gate does not answer 401 before the response is reached. */
function context(path: string): APIContext {
	return apiContextStub(
		new Request(`http://localhost${path}`, { headers: { 'Accept-Encoding': 'gzip' } }),
		{ isPrerendered: true, routePattern: path },
	)
}

describe('middleware compression', () => {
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

	async function serve(path: string): Promise<Response> {
		const response = await onRequest(
			context(path),
			async () =>
				new Response(await Promise.resolve(HTML), {
					headers: { 'Content-Type': 'text/html; charset=utf-8' },
				}),
		)

		if (!(response instanceof Response)) {
			throw new TypeError('The middleware returned no response')
		}

		return response
	}

	it('gzips a page response and keeps the headers the middleware set', async () => {
		const response = await serve('/feed/subscriptions')
		const decompressed = response.body?.pipeThrough(new DecompressionStream('gzip'))

		expect(response.headers.get('Content-Encoding')).toBe('gzip')
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
		expect(await new Response(decompressed).text()).toBe(HTML)
	})

	it('leaves a player proxy response uncompressed', async () => {
		const response = await serve('/player/proxy/a')

		expect(response.headers.has('Content-Encoding')).toBe(false)
		expect(response.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin')
		expect(await response.text()).toBe(HTML)
	})
})
