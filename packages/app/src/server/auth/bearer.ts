import type { User } from '../user'
import { isCompatPath } from './invidious/credentials'
import { loadUser } from './session'
import { tokenService } from './token-service'

const BEARER = /^Bearer(?:\s+(?<token>\S+))?\s*$/iu

/*
 * The paths the app calls with its access token: the native API (the imports included), the media
 * endpoints it renders and the player routes its own engine plays through. Pages, `/account/` and
 * `/partials/*` among them, stay cookie-only, and `/api/v1/*` keeps its own `svt_` tokens.
 */
export function isBearerPath(pathname: string): boolean {
	if (
		pathname.startsWith('/img/') ||
		pathname.startsWith('/avatars/') ||
		pathname.startsWith('/player/')
	) {
		return true
	}

	return (
		pathname.startsWith('/api/') &&
		pathname !== '/api/v1' &&
		!pathname.startsWith('/api/v1/') &&
		!isCompatPath(pathname)
	)
}

/** The token of an `Authorization: Bearer` header: `''` when it carries none, null for other schemes. */
export function bearerToken(request: Request): string | null {
	const match = BEARER.exec(request.headers.get('Authorization') ?? '')

	return match ? (match.groups?.token ?? '') : null
}

/** True when a request to `pathname` is authenticating with a bearer token, valid or not. */
export function carriesBearer(request: Request, pathname: string): boolean {
	return isBearerPath(pathname) && bearerToken(request) !== null
}

/**
 * Verifies the access token without touching the database beyond the user cache.
 * Null when the request carries no bearer header; `'invalid'` when it carries one that doesn't verify.
 */
export async function resolveBearer(
	request: Request,
): Promise<{ user: User; sessionId: string } | 'invalid' | null> {
	const token = bearerToken(request)

	if (token === null) {
		return null
	}

	const claims = token === '' ? null : await tokenService.verifyAccess(token)
	const user = claims ? loadUser(claims.sub) : null

	return claims && user ? { user, sessionId: claims.sid } : 'invalid'
}

/** Sign-in, refresh, registration and TV pairing run before the app holds a token and send no `Origin`. */
export const TOKEN_FREE_PATHS: ReadonlySet<string> = new Set([
	'/api/auth/sessions',
	'/api/auth/refresh',
	'/api/auth/register',
	'/api/auth/pairings',
	'/api/auth/pairings/token',
])

/**
 * Requests the cross-site check must let through: a bearer token can't be attached by another site,
 * and the token-free auth endpoints are plain POSTs from a native client with no browser headers.
 */
export function bearerCsrfExempt(request: Request, pathname: string): boolean {
	if (carriesBearer(request, pathname)) {
		return true
	}

	return (
		request.method === 'POST' &&
		TOKEN_FREE_PATHS.has(pathname) &&
		!request.headers.has('Origin') &&
		!request.headers.has('Sec-Fetch-Site')
	)
}
