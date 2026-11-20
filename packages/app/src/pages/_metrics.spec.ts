import { env } from 'bun'
import { afterEach, describe, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'

import { apiContextStub } from '#tests/setup/astro'

import { GET } from './metrics'

const handle: APIRoute = GET

async function scrape(clientAddress: string, headers: Record<string, string> = {}) {
	const response = await handle(
		apiContextStub(new Request('http://localhost/metrics', { headers }), { clientAddress }),
	)

	return response
}

describe('GET /metrics without SOUSVIDE_METRICS_TOKEN', () => {
	const original = env.NODE_ENV

	afterEach(() => {
		env.NODE_ENV = original
	})

	it('serves direct loopback scrapes outside production', async () => {
		env.NODE_ENV = 'development'

		const response = await scrape('127.0.0.1')

		expect(response.status).toBe(200)
	})

	it('returns 404 in production, even from loopback', async () => {
		env.NODE_ENV = 'production'

		const response = await scrape('127.0.0.1')

		expect(response.status).toBe(404)
	})

	it('returns 404 for non-loopback clients outside production', async () => {
		env.NODE_ENV = 'development'

		const response = await scrape('203.0.113.9')

		expect(response.status).toBe(404)
	})
})
