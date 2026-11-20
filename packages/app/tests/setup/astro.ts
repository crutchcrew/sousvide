import type { APIContext, AstroCookies } from 'astro'
import { createContext } from 'astro/middleware'

type Locals = Partial<App.Locals>

export type ApiContextOverrides = Partial<Omit<APIContext, 'locals'>> & { locals?: Locals }

const ORIGIN = 'http://localhost'

/* The locals the middleware always sets, so a spec only names the ones its handler reads. */
function anonymousLocals(locals: Locals = {}): App.Locals {
	return { user: null, apiToken: null, sessionId: null, credential: null, ...locals }
}

/*
 * Astro's own `createContext` builds the base: `AstroCookies` has private fields, so only the real
 * class satisfies the type, and the factory keeps `url`, `cookies` and the redirect/rewrite
 * helpers consistent with what the runtime hands a handler.
 */
function baseContext(request: Request, locals?: Locals): APIContext {
	return createContext({
		request,
		defaultLocale: '',
		locals: anonymousLocals(locals),
		clientAddress: '127.0.0.1',
	})
}

/*
 * A real `AstroCookies` seeded with `initial`. Read what a handler set with `[...cookies.headers()]`
 * (one `Set-Cookie` string each).
 */
export function cookiesStub(initial: Record<string, string> = {}): AstroCookies {
	const cookie = Object.entries(initial)
		.map(([name, value]) => `${name}=${value}`)
		.join('; ')

	const request = new Request(ORIGIN)

	if (cookie !== '') {
		request.headers.set('cookie', cookie)
	}

	return baseContext(request).cookies
}

/*
 * A complete `APIContext` for a handler or middleware. `url` comes from `request`, `cookies` read
 * the request's `Cookie` header, and every other member is a working default; `overrides` replace
 * members (`locals` merges into the anonymous defaults).
 */
export function apiContextStub(request: Request, overrides: ApiContextOverrides = {}): APIContext {
	const { locals, ...members } = overrides

	return { ...baseContext(request, locals), ...members, locals: anonymousLocals(locals) }
}
