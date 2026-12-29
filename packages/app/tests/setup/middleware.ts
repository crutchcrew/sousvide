import { mock } from 'bun:test'

import type { APIContext } from 'astro'
import { defineMiddleware } from 'astro/middleware'

import type * as middleware from '#/middleware'

/* The mocks must be in place before the real middleware is imported. */
export async function mockMiddlewareModules(): Promise<void> {
	await mock.module('astro:middleware', () => ({ defineMiddleware }))
	await mock.module('#/jobs', () => ({}))
	await mock.module('#/server/jobs', () => ({}))
}

export async function loadMiddleware(): Promise<typeof middleware> {
	/* Suppress process signal registration while importing the real request lifecycle. */
	const previousLifecycle = globalThis.sousvideLifecycle

	globalThis.sousvideLifecycle ??= {
		draining: false,
		inFlight: 0,
		shutdown: async () => {
			await Promise.resolve()
		},
	}

	const loaded = await import('#/middleware')

	globalThis.sousvideLifecycle = previousLifecycle

	return loaded
}

export async function serve(ctx: APIContext, response = new Response('{}')): Promise<Response> {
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
