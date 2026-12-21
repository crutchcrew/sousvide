import { beforeAll, describe, expect, it, mock } from 'bun:test'

import { defineMiddleware } from 'astro/middleware'

import { startSession } from '#/server/auth/session'
import { db } from '#/server/db'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import type * as middleware from './middleware'

const HTML = { 'Content-Type': 'text/html; charset=utf-8' }

let onRequest: typeof middleware.onRequest

/** The `Cache-Control` the middleware leaves on `response`, routed for a GET of `path` by a `role` or nobody. */
async function policyOf(
	path: string,
	response: Response,
	role: 'user' | 'admin' | null = 'user',
): Promise<string | null> {
	const ctx = apiContextStub(
		new Request(`http://localhost${path}`, { headers: { Accept: 'text/html' } }),
		{ routePattern: path },
	)

	if (role !== null) {
		const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
		const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}`, role })

		await startSession(ctx.cookies, row.id, null)
	}

	const answer = await onRequest(ctx, async () => {
		const routed = await Promise.resolve(response)

		return routed
	})

	if (!(answer instanceof Response)) {
		throw new TypeError('The middleware returned no response')
	}

	return answer.headers.get('Cache-Control')
}

describe('middleware page cache policy', () => {
	beforeAll(async () => {
		await mock.module('astro:middleware', () => ({ defineMiddleware }))
		await mock.module('./jobs', () => ({}))
		await mock.module('./server/jobs', () => ({}))
		const previousLifecycle = globalThis.sousvideLifecycle
		// oxlint-disable-next-line eslint/no-empty-function -- shutdown is never called while importing.
		globalThis.sousvideLifecycle ??= { draining: false, inFlight: 0, shutdown: async () => {} }
		;({ onRequest } = await import('./middleware'))
		globalThis.sousvideLifecycle = previousLifecycle
	})

	it.each([
		'/',
		'/account',
		'/account/security',
		'/feed/history',
		'/feed/subscriptions?tab=latest',
		'/_server-islands/SidebarSubscriptions',
	])('keeps signed-in %s out of every cache', async (path) => {
		expect(await policyOf(path, new Response('<p>mine</p>', { headers: HTML }))).toBe('no-store')
	})

	it('keeps a signed-in partial out of every cache, whatever its type', async () => {
		expect(await policyOf('/partials/home-feed', new Response('<li>mine</li>'))).toBe('no-store')
	})

	it('keeps an anonymous page out of every cache, as it renders the visitor cookies', async () => {
		expect(await policyOf('/signin', new Response('<html></html>', { headers: HTML }), null)).toBe(
			'no-store',
		)
	})

	it('keeps the policy a route set', async () => {
		const response = new Response('<html></html>', {
			headers: { ...HTML, 'Cache-Control': 'private, max-age=60' },
		})

		expect(await policyOf('/account', response)).toBe('private, max-age=60')
	})

	it('keeps admin-only documentation private for its admin', async () => {
		const response = new Response('<html></html>', { headers: HTML })

		expect(await policyOf('/docs/install/docker', response, 'admin')).toBe('private')
	})

	it.each([
		['application/json', '/api/instance'],
		['image/webp', '/img/a/b.jpg'],
		['text/javascript', '/_astro/a.js'],
	])('adds nothing to a %s response', async (type, path) => {
		const response = new Response('x', { headers: { 'Content-Type': type } })

		expect(await policyOf(path, response)).toBeNull()
	})
})
