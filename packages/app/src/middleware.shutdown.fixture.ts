/*
 * The tests of `middleware.shutdown.spec.ts`. They run in a child process of their own, which that
 * spec starts with an in-memory database: the real middleware opens and migrates the configured
 * database when it is imported, and the config of a run is read once, so only a fresh process can
 * give this file a database of its own. Not collected by `bun test` (no `.spec` in the name).
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test'

import { defineMiddleware } from 'astro/middleware'

import { apiContextStub } from '#tests/setup/astro'

import type * as middleware from './middleware'
import { config } from './server/config'
import { requestShutdown } from './server/shutdown-hooks'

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

async function request(next: () => Promise<Response>): Promise<Response> {
	const { onRequest } = await loadMiddleware()

	const answer = await onRequest(
		apiContextStub(new Request('http://localhost/healthz'), { routePattern: '/healthz' }),
		next,
	)

	if (!(answer instanceof Response)) {
		throw new TypeError('The middleware returned no response')
	}

	return answer
}

describe('middleware during early shutdown', () => {
	/* The mocks must be in place before the real middleware is imported. */
	beforeAll(async () => {
		await mock.module('astro:middleware', () => ({ defineMiddleware }))

		await mock.module('./jobs', () => ({}))

		await mock.module('./server/jobs', () => ({}))
	})

	it('runs on an in-memory database of its own', () => {
		expect(config.databasePath).toBe(':memory:')
	})

	it('refuses new requests once shutdown was requested and lets an admitted one finish', async () => {
		const release = Promise.withResolvers<true>()

		const entered = Promise.withResolvers<true>()

		const admitted = request(async () => {
			entered.resolve(true)
			await release.promise

			return new Response('ok')
		})

		await entered.promise
		requestShutdown()

		const page = mock(async () => new Response('ok'))
		const refused = await request(page)

		expect(refused.status).toBe(503)
		expect(await refused.text()).toBe('degraded\n')
		expect(refused.headers.get('Retry-After')).toBe('5')
		expect(page).not.toHaveBeenCalled()

		release.resolve(true)
		const finished = await admitted

		expect(finished.status).toBe(200)

		globalThis.sousvideShutdownRequested = undefined
	})

	it('serves requests normally while no shutdown was requested', async () => {
		const answer = await request(async () => new Response('ok'))

		expect(answer.status).toBe(200)
	})
})
