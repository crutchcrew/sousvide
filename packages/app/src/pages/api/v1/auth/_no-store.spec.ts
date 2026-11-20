import { Glob } from 'bun'
import { describe, expect, it } from 'bun:test'

import { userFactory } from '#tests/factories/user'

type Handler = (
	ctx: {
		request: Request
		url: URL
		params: Record<string, string | undefined>
		locals: { user: unknown; apiToken: { id: string; scopes: string[] } | null }
	},
	enabled?: boolean,
) => Promise<Response>

/* A preflight carries nothing personal, and `Access-Control-Max-Age` rules its cache, not `Cache-Control`. */
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'ALL']

/* Every route file under this directory, read from disk so a new one cannot be left out. */
const files = [...new Glob('**/*.ts').scanSync(import.meta.dir)]
	.filter((file) => !file.endsWith('.spec.ts'))
	.toSorted()

const modules = await Promise.all(
	files.map(async (file) => {
		// SAFETY: a route module exports its handlers by HTTP method.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A module read from disk has no static type.
		const module = (await import(`./${file}`)) as Record<string, Handler | undefined>

		return { file, module }
	}),
)

const routes = modules.flatMap(({ file, module }) =>
	METHODS.flatMap((method) => {
		const handler = module[method]

		return handler === undefined
			? []
			: [{ name: `${method} ${file}`, method: method === 'ALL' ? 'GET' : method, handler }]
	}),
)

function context(method: string, locals: { user: unknown; scopes?: string[] }) {
	const url = new URL('https://local.test/api/v1/auth/anything')
	const { user, scopes } = locals

	return {
		request: new Request(url, { method }),
		url,
		params: {},
		locals: { user, apiToken: scopes === undefined ? null : { id: 'token', scopes } },
	}
}

describe('/api/v1/auth/*', () => {
	it('finds the route files on disk', () => {
		expect(files).toContain('playlists/[plid]/videos/[indexId].ts')
		expect(routes.length).toBeGreaterThanOrEqual(files.length)
	})

	it.each(routes)('$name answers no-store whoever asks', async ({ method, handler }) => {
		const unscoped = context(method, { user: userFactory.build(), scopes: [] })

		const responses = await Promise.all([
			handler(context(method, { user: null }), true),
			handler(unscoped, true),
			handler(context(method, { user: null }), false),
		])

		/* Anonymous, a token without the scope, and the API switched off: all refused before the handler. */
		expect(
			responses.map((response) => ({
				refused: response.status === 403 || response.status === 404,
				cache: response.headers.get('Cache-Control'),
			})),
		).toEqual([
			{ refused: true, cache: 'no-store' },
			{ refused: true, cache: 'no-store' },
			{ refused: true, cache: 'no-store' },
		])
	})
})
