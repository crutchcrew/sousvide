import { describe, expect, it } from 'bun:test'

import { config } from '#/server/config'
import { assertContract } from '#/server/invidious/contracts/assert'
import { statsContract } from '#/server/invidious/contracts/stats'
import { UPSTREAM } from '#/server/invidious/upstream'

import * as stats from './stats'

const get = stats.GET

const options = stats.OPTIONS

const context = { locals: { user: null } }

describe('_stats', () => {
	it('stats is disabled by default', async () => {
		const response = await get(context, false)
		expect(response.status).toBe(404)
		expect(await response.json()).toEqual({ error: 'Not found' })
	})

	it.each(['/api/v1/stats', '/api/v1/stats/'])(
		'enabled stats at %s has exactly the upstream body',
		async (path) => {
			const response = await get(
				{ ...context, url: new URL(`https://example.test${path}`) },
				true,
				false,
			)

			expect(response.status).toBe(200)
			const body = await response.json()
			assertContract(statsContract, body)
			expect(body).toEqual({
				version: '2.0',
				software: { name: 'invidious', version: UPSTREAM.version, branch: 'sousvide' },
				openRegistrations: config.sousvideRegistration === 'open',
			})
			expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
		},
	)

	it('stats OPTIONS supports cross-origin clients', () => {
		const response = options(context, true)
		expect(response.status).toBe(204)
		expect(Object.fromEntries(response.headers)).toEqual({
			'access-control-allow-origin': '*',
			'access-control-allow-methods': 'GET, POST, DELETE, PATCH, OPTIONS',
			'access-control-allow-headers': 'Authorization, Content-Type',
			'access-control-max-age': '86400',
		})
	})
})
