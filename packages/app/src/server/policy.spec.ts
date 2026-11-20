import { describe, expect, it } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { anonymousDenial } from './policy'

const { db } = createTestDb()

const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

// ---------------------------------------------------------------------------
// The central gate, anonymousDenial (per-route cases live next to each route)
// ---------------------------------------------------------------------------

interface Caller {
	user?: typeof aliceUser
	publicMode?: boolean
	invidiousApi?: boolean
}

function denial(
	method: string,
	path: string,
	{ user, publicMode, invidiousApi = true }: Caller = {},
) {
	return anonymousDenial({
		request: new Request(`http://localhost${path}`, { method }),
		url: new URL(`http://localhost${path}`),
		user: user ?? null,
		publicMode: publicMode ?? false,
		invidiousApi,
	})
}

describe('policy', () => {
	describe('anonymousDenial', () => {
		it('private mode allows signed AirPlay receiver paths', () => {
			expect(
				denial('GET', `/player/dQw4w9WgXcQ/airplay/1791671074/${'a'.repeat(43)}/master.m3u8`),
			).toBeNull()
		})

		it.each(['/player/dQw4w9WgXcQ/airplay', '/player/dQw4w9WgXcQ/airplay/1/x/master.m3u8'])(
			'private mode denies unsigned AirPlay path %s',
			(path) => {
				expect(denial('GET', path)?.status).toBe(401)
			},
		)

		it.each([
			['GET', '/player/dQw4w9WgXcQ/storyboard/0'],
			['POST', '/player/dQw4w9WgXcQ/sabr'],
			['POST', '/player/dQw4w9WgXcQ/license'],
			['GET', '/player/proxy/videoplayback'],
			['GET', '/img/dQw4w9WgXcQ/hqdefault.jpg'],
			['GET', '/img/usr/avatar=s88'],
			['GET', '/api/watch/dQw4w9WgXcQ?parts=counts'],
			['GET', '/search?q=x'],
			['GET', '/watch?v=dQw4w9WgXcQ'],
			['GET', '/@handle'],
			['GET', '/ui'],
			['GET', '/ui/button/default'],
			['GET', '/_image?href=x'],
		])('private mode denies anonymous %s %s', (method, path) => {
			const response = denial(method, path)
			// Pages redirect to sign-in; everything else answers 401.
			expect(response?.status).toBeOneOf([302, 401])

			if (response?.status === 302) {
				expect(response.headers.get('Location')).toStartWith('/signin')
			}
		})

		it('private mode answers anonymous server islands with 401, never a redirect', () => {
			expect(denial('GET', '/_server-islands/SidebarSubscriptions')?.status).toBe(401)
		})

		it('private mode answers anonymous partials with 401, never a redirect', () => {
			expect(denial('GET', '/partials/home-feed')?.status).toBe(401)
		})

		it.each(['/signin', '/signup', '/signout', '/healthz', '/api/instance'])(
			'private mode leaves open path %s alone',
			(path) => {
				expect(denial('GET', path)).toBeNull()
				expect(denial('POST', path)).toBeNull()
			},
		)

		it('private mode no longer opens the deleted /auth/ form routes', () => {
			expect(denial('POST', '/auth/register')?.status).toBe(401)
			expect(denial('POST', '/auth/signout')?.status).toBe(401)
			expect(denial('GET', '/auth/invitation')?.status).toBe(302)
		})

		it('public mode and signed-in users pass the gate', () => {
			expect(denial('GET', '/player/dQw4w9WgXcQ/storyboard/0', { publicMode: true })).toBeNull()
			expect(denial('POST', '/api/playlists', { publicMode: true })).toBeNull()
			expect(denial('POST', '/api/playlists', { user: aliceUser })).toBeNull()
		})
	})

	describe('Invidious anonymous gate', () => {
		it.each(['/api/v1/stats', '/api/v1/stats/'])('stats is open at %s', (path) => {
			expect(denial('GET', path)).toBeNull()
		})

		it('private compat paths return JSON 403 with CORS while native APIs stay 401', async () => {
			const response = denial('GET', '/api/v1/videos/id')
			expect(response?.status).toBe(403)
			expect(await response?.json()).toEqual({ error: 'Sign in required' })
			expect(response?.headers.get('Access-Control-Allow-Origin')).toBe('*')
			expect(denial('GET', '/api/watch/id')?.status).toBe(401)
		})

		it('preflight passes the anonymous gate', () => {
			expect(denial('OPTIONS', '/api/v1/videos/id')).toBeNull()
		})

		it.each([false, true])(
			'disabled compat paths return JSON 404, public=%s',
			async (publicMode) => {
				await Promise.all(
					['/api/v1/stats', '/api/v1/config', '/api/v1/stats/'].map(async (path) => {
						const response = denial('GET', path, { publicMode, invidiousApi: false })
						expect(response?.status).toBe(404)
						expect(await response?.json()).toEqual({ error: 'Not found' })
					}),
				)
			},
		)
	})
})
