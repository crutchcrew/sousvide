import { beforeAll, describe, expect, it, mock } from 'bun:test'

import { defineMiddleware } from 'astro/middleware'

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

/** What the middleware answers an anonymous page request with this `Sec-Fetch-Site`, and whether the page ran. */
async function visit(path: string, routePattern: string, site: string) {
	const { onRequest } = await loadMiddleware()

	const page = mock(async () => {
		const response = await Promise.resolve(new Response('ok'))

		return response
	})

	const request = new Request(`http://localhost${path}`, { headers: { 'Sec-Fetch-Site': site } })
	const answer = await onRequest(apiContextStub(request, { routePattern }), page)

	if (!(answer instanceof Response)) {
		throw new TypeError('The middleware returned no response')
	}

	return {
		status: answer.status,
		location: answer.headers.get('Location'),
		ran: page.mock.calls.length,
	}
}

describe('middleware pairing code from another site', () => {
	/* The mocks must be in place before the real middleware is imported. */
	beforeAll(async () => {
		await mock.module('astro:middleware', () => ({ defineMiddleware }))

		await mock.module('./jobs', () => ({}))

		await mock.module('./server/jobs', () => ({}))
	})

	it.each([
		['/pair?code=KDBW-TXRM', '/pair', '/pair'],
		['/%70air?code=KDBW-TXRM', '/pair', '/pair'],
		['/signin?next=%2Fpair%3Fcode%3DKDBW-TXRM', '/signin', '/signin?next=%2Fpair'],
	])(
		'redirects %s without the code before the page or the sign-in gate runs',
		async (path, routePattern, location) => {
			expect(await visit(path, routePattern, 'cross-site')).toEqual({
				status: 302,
				location,
				ran: 0,
			})
		},
	)

	it('lets a scanned or typed address through to the gate with its code', async () => {
		expect(await visit('/pair?code=KDBW-TXRM', '/pair', 'none')).toMatchObject({
			status: 302,
			location: '/signin?next=%2Fpair%3Fcode%3DKDBW-TXRM',
		})
	})
})
