import { describe, expect, it } from 'bun:test'

import * as fallback from './[...path]'

const all = fallback.ALL

const options = fallback.OPTIONS

describe('_[...path]', () => {
	it.each(['GET', 'POST', 'DELETE', 'PATCH', 'PUT', 'HEAD'])(
		'unknown compat paths including PeerTube config return JSON 404 for %s',
		async (method) => {
			await Promise.all(
				[false, true].flatMap((enabled) =>
					['config', 'unknown', 'auth/preferences'].map(async (path) => {
						const response = await all(
							{
								locals: { user: null },
								request: new Request(`https://example.test/api/v1/${path}`, { method }),
							},
							enabled,
						)

						expect(response.status).toBe(404)
						expect(await response.json()).toEqual({ error: 'Not found' })
						expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
					}),
				),
			)
		},
	)

	it('unknown paths support preflight only when enabled', () => {
		expect(options({ locals: { user: null } }, true).status).toBe(204)
		expect(options({ locals: { user: null } }, false).status).toBe(404)
	})
})
