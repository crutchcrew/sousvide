import { Glob } from 'bun'
import { describe, expect, it } from 'bun:test'

import { TOKEN_FREE_PATHS } from './auth/bearer'
import { anonymousDenial } from './policy'

/*
 * Every native API route on disk, as a request path. `/api/v1/**` is the Invidious API, with its own
 * gate and open paths; `/api/manifest/**` serves signed media, where the signature in the path is
 * the credential. A `[param]` segment gets a placeholder: no open path has one.
 */
function nativeApiPaths(): string[] {
	const files = new Glob('**/*.ts').scanSync({ cwd: `${import.meta.dir}/../pages/api` })

	return [...files].flatMap((file) => {
		const skipped =
			file.endsWith('.spec.ts') ||
			file.split('/').some((segment) => segment.startsWith('_')) ||
			file.startsWith('v1/') ||
			file.startsWith('manifest/')

		if (skipped) {
			return []
		}

		const route = file
			.replace(/\.ts$/u, '')
			.replace(/(?:^|\/)index$/u, '')
			.replaceAll(/\[[^\]]+\]/gu, 'x')

		return [route === '' ? '/api' : `/api/${route}`]
	})
}

function isOpen(path: string, method: string): boolean {
	const url = new URL(`http://localhost${path}`)

	return (
		anonymousDenial({
			request: new Request(url, { method }),
			url,
			user: null,
			publicMode: false,
		}) === null
	)
}

describe('anonymousDenial on the native API', () => {
	const paths = nativeApiPaths()

	it('finds the routes on disk', () => {
		expect(paths).toContain('/api/instance')
		expect(paths).toContain('/api/account')
		expect(paths).toContain('/api/imports/x')
		expect(paths.length).toBeGreaterThan(30)
	})

	it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])(
		'private mode opens exactly the token-free paths, /api/instance and the engine’s calls to an anonymous %s',
		(method) => {
			const open = paths.filter((path) => isOpen(path, method))

			// The engine's calls authenticate in their handlers (the engine secret), like /metrics
			expect(open.toSorted()).toEqual(
				[
					...TOKEN_FREE_PATHS,
					'/api/instance',
					'/api/engine/po-token-ignored',
					'/api/engine/invalidate',
					'/api/engine/limits',
					'/api/engine/signin-attempt',
				].toSorted(),
			)
		},
	)

	it.each([
		'/api/auth/pairings/KDBW-TXRM',
		'/api/auth/sessions/current',
		'/api/account',
		'/api/imports/status',
		'/api/account/avatar',
		'/api/playlists',
	])('private mode answers an anonymous POST %s with 401', (path) => {
		const url = new URL(`http://localhost${path}`)
		const request = new Request(url, { method: 'POST' })

		expect(anonymousDenial({ request, url, user: null, publicMode: false })?.status).toBe(401)
	})
})
