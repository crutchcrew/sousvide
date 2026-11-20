import { describe, expect, it, mock } from 'bun:test'

import { routeOrApiNotFound } from './api-not-found'

const envelope = { error: { code: 'NOT_FOUND', message: 'Not found' } }

function request(path: string, routePattern: string) {
	return { url: new URL(`http://localhost${path}`), routePattern }
}

describe('routeOrApiNotFound', () => {
	describe('when no route matches the path', () => {
		it.each(['/api/nope', '/api/subscriptions/UC123/extra', '/api/manifest/nope', '/api', '/api/'])(
			'answers the envelope for %s without rendering the not-found page',
			async (path) => {
				const run = mock(async () => {
					const page = await Promise.resolve(new Response('<html>', { status: 404 }))

					return page
				})

				const response = await routeOrApiNotFound(request(path, '/404'), run)

				expect({
					status: response.status,
					type: response.headers.get('Content-Type'),
					body: await response.json(),
					rendered: run.mock.calls.length,
				}).toEqual({
					status: 404,
					type: 'application/json;charset=utf-8',
					body: envelope,
					rendered: 0,
				})
			},
		)

		it.each(['/nope', '/api/v1', '/api/v1/nope', '/apiary', '/player/nope'])(
			'leaves %s to the route',
			async (path) => {
				const page = new Response('<html>', { status: 404 })

				const response = await routeOrApiNotFound(request(path, '/404'), async () => {
					const rendered = await Promise.resolve(page)

					return rendered
				})

				expect(response).toBe(page)
			},
		)
	})

	describe('when a route matches', () => {
		it('answers the envelope for a method the route has no handler for', async () => {
			const response = await routeOrApiNotFound(
				request('/api/subscriptions/UC123', '/api/subscriptions/[channelId]'),
				async () => {
					const empty = await Promise.resolve(new Response(null, { status: 404 }))

					return empty
				},
			)

			expect({ status: response.status, body: await response.json() }).toEqual({
				status: 404,
				body: envelope,
			})
		})

		it.each([
			[
				'a 404 the route wrote',
				Response.json({ error: { code: 'VIDEO_NOT_FOUND' } }, { status: 404 }),
			],
			[
				'the headers of a HEAD for such a 404',
				new Response(null, { status: 404, headers: { 'Content-Type': 'application/json' } }),
			],
			[
				'an empty 404 the route wrote with a header of its own',
				new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } }),
			],
			['an empty answer that is not a 404', new Response(null, { status: 204 })],
		])('keeps %s', async (_name, answer) => {
			const response = await routeOrApiNotFound(
				request('/api/watch/dQw4w9WgXcQ', '/api/watch/[id]'),
				async () => {
					const routed = await Promise.resolve(answer)

					return routed
				},
			)

			expect(response).toBe(answer)
		})
	})
})
