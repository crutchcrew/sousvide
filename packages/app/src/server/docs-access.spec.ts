import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { configSchema } from './config'
import { docsAccess, docsCachePolicy, docsDenial, isDocsPath, requestDenial } from './docs-access'

const { db } = createTestDb()

const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const adminUser = await userRowFactory
	.transient({ db })
	.create({ displayName: 'Ada', role: 'admin' })

interface Caller {
	user?: typeof aliceUser
	publicMode?: boolean
}

const DOCS_PAGES = ['/docs', '/docs/', '/docs/install/docker']

const DOCS_MACHINE_PATHS = [
	'/docs/install/docker.md',
	'/docs/search.json',
	'/llms.txt',
	'/llms-full.txt',
]

function docs(
	method: string,
	path: string,
	{ user, publicDocs, publicMode }: Caller & { publicDocs: boolean },
) {
	return requestDenial({
		request: new Request(`http://localhost${path}`, { method }),
		url: new URL(`http://localhost${path}`),
		user: user ?? null,
		publicMode: publicMode ?? false,
		publicDocs,
	})
}

describe('documentation access', () => {
	describe('SOUSVIDE_PUBLIC_DOCS', () => {
		it('defaults to false and accepts true', () => {
			expect(configSchema({})).toMatchObject({ SOUSVIDE_PUBLIC_DOCS: 'false' })
			expect(configSchema({ SOUSVIDE_PUBLIC_DOCS: 'true' })).toMatchObject({
				SOUSVIDE_PUBLIC_DOCS: 'true',
			})
		})

		it.each(['yes', '1', 'TRUE', 'on'])('rejects %j', (value) => {
			expect(configSchema({ SOUSVIDE_PUBLIC_DOCS: value })).toBeInstanceOf(type.errors)
		})
	})

	describe('isDocsPath', () => {
		it.each([...DOCS_PAGES, ...DOCS_MACHINE_PATHS])('%s is documentation', (path) => {
			expect(isDocsPath(path)).toBe(true)
		})

		it.each([
			'/',
			'/docsx',
			'/docs-evil',
			'/docs-evil/page',
			'/doc',
			'/api/docs',
			'/llms.txt/',
			'/llms.txtx',
			'/llms-full.txt.bak',
			'/Docs',
			'/api/playlists',
			'/watch',
		])('%s is not documentation', (path) => {
			expect(isDocsPath(path)).toBe(false)
		})

		it('dot segments are resolved by URL before the check, so they cannot reach other routes', () => {
			expect(isDocsPath(new URL('http://localhost/docs/../api/playlists').pathname)).toBe(false)
			expect(isDocsPath(new URL('http://localhost/docs/%2e%2e/api/playlists').pathname)).toBe(false)
			expect(isDocsPath(new URL('http://localhost/api/../docs/install').pathname)).toBe(true)
		})
	})

	describe('docsAccess', () => {
		it.each([
			[null, true, 'allow'],
			[aliceUser, true, 'allow'],
			[adminUser, true, 'allow'],
			[null, false, 'sign-in'],
			[aliceUser, false, 'not-found'],
			[adminUser, false, 'allow'],
		] as const)('user %#: SOUSVIDE_PUBLIC_DOCS=%s gives %s', (user, publicDocs, expected) => {
			expect(docsAccess(user, publicDocs)).toBe(expected)
		})
	})

	describe('docsDenial', () => {
		it.each([false, true])('admins read every docs path (access mode public: %s)', (publicMode) => {
			for (const path of [...DOCS_PAGES, ...DOCS_MACHINE_PATHS]) {
				expect(docs('GET', path, { user: adminUser, publicDocs: false, publicMode })).toBeNull()
			}
		})

		it.each([false, true])(
			'SOUSVIDE_PUBLIC_DOCS=true opens every docs path to signed-out visitors (access mode public: %s)',
			(publicMode) => {
				for (const path of [...DOCS_PAGES, ...DOCS_MACHINE_PATHS]) {
					expect(docs('GET', path, { publicDocs: true, publicMode })).toBeNull()
					expect(docs('GET', path, { user: aliceUser, publicDocs: true, publicMode })).toBeNull()
				}
			},
		)

		it.each([false, true])(
			'signed-in non-admins get a 404 without SOUSVIDE_PUBLIC_DOCS (access mode public: %s)',
			(publicMode) => {
				for (const path of [...DOCS_PAGES, ...DOCS_MACHINE_PATHS]) {
					expect(
						docs('GET', path, { user: aliceUser, publicDocs: false, publicMode })?.status,
					).toBe(404)
				}
			},
		)

		it.each([false, true])(
			'signed-out visitors are sent to sign-in for pages (access mode public: %s)',
			(publicMode) => {
				for (const path of DOCS_PAGES) {
					const response = docs('GET', path, { publicDocs: false, publicMode })
					expect(response?.status).toBe(302)
					expect(response?.headers.get('Location')).toBe(`/signin?next=${encodeURIComponent(path)}`)
				}
			},
		)

		it.each([false, true])(
			'signed-out requests for machine endpoints get 401 (access mode public: %s)',
			(publicMode) => {
				for (const path of DOCS_MACHINE_PATHS) {
					expect(docs('GET', path, { publicDocs: false, publicMode })?.status).toBe(401)
				}
			},
		)

		it('signed-out writes to a docs path get 401, never a redirect', () => {
			expect(docs('POST', '/docs/install/docker', { publicDocs: false })?.status).toBe(401)
		})

		it('denials are not cacheable', () => {
			expect(docs('GET', '/docs', { publicDocs: false })?.headers.get('Cache-Control')).toBe(
				'no-store',
			)
			expect(
				docs('GET', '/docs', { user: aliceUser, publicDocs: false })?.headers.get('Cache-Control'),
			).toBe('no-store')
		})

		it('other paths are not its business', () => {
			const request = new Request('http://localhost/watch')
			const url = new URL('http://localhost/watch')
			expect(docsDenial({ request, url, user: null, publicDocs: false })).toBeNull()
		})
	})

	describe('requestDenial with SOUSVIDE_PUBLIC_DOCS=true', () => {
		it.each([
			['GET', '/watch?v=dQw4w9WgXcQ'],
			['GET', '/'],
			['GET', '/search?q=x'],
			['GET', '/docsx'],
			['GET', '/docs-evil'],
			['GET', '/docs-evil/page.md'],
			['GET', '/docs/../api/playlists'],
			['GET', '/docs/%2e%2e/api/playlists'],
			['GET', '/llms.txt.bak'],
			['POST', '/api/playlists'],
			['GET', '/player/proxy/videoplayback'],
			['GET', '/metrics'],
		])('private instance still denies anonymous %s %s', (method, path) => {
			const response = docs(method, path, { publicDocs: true })
			expect(response?.status).toBeOneOf([302, 401])
		})

		it('a private instance leaves its sign-in pages alone', () => {
			expect(docs('GET', '/signin', { publicDocs: true })).toBeNull()
		})

		it('a public instance without SOUSVIDE_PUBLIC_DOCS still hides the docs but not the library', () => {
			expect(docs('GET', '/watch', { publicDocs: false, publicMode: true })).toBeNull()
			expect(docs('GET', '/docs', { publicDocs: false, publicMode: true })?.status).toBe(302)
		})
	})

	describe('docsCachePolicy', () => {
		it.each([...DOCS_PAGES, ...DOCS_MACHINE_PATHS])(
			'marks %s private while the docs are for admins only',
			(path) => {
				expect(docsCachePolicy(path, false)).toBe('private')
			},
		)

		it.each([...DOCS_PAGES, ...DOCS_MACHINE_PATHS])(
			'leaves %s alone with SOUSVIDE_PUBLIC_DOCS=true',
			(path) => {
				expect(docsCachePolicy(path, true)).toBeNull()
			},
		)

		it.each(['/', '/watch', '/docsx', '/api/playlists'])('leaves %s alone', (path) => {
			expect(docsCachePolicy(path, false)).toBeNull()
		})
	})

	describe('the not-found page', () => {
		it.each([false, true])(
			'is open to signed-out visitors on a private instance, so a docs 404 can render (SOUSVIDE_PUBLIC_DOCS=%s)',
			(publicDocs) => {
				expect(docs('GET', '/404', { publicDocs })).toBeNull()
			},
		)
	})
})
