import { isAdmin } from './admin'
import { signInUrl } from './auth/next-path'
import { config } from './config'
import { anonymousDenial, isPublicMode } from './policy'
import type { User } from './user'

/** Documentation (/docs and its machine-readable siblings) is never part of the open surface of a private instance. */
export function isDocsPath(pathname: string): boolean {
	return (
		pathname === '/docs' ||
		pathname.startsWith('/docs/') ||
		pathname === '/llms.txt' ||
		pathname === '/llms-full.txt'
	)
}

/** Files read by tools rather than people: a missing sign-in answers 401 there, not a redirect. */
function isDocsMachinePath(pathname: string): boolean {
	return (
		pathname !== '/docs' &&
		pathname !== '/docs/' &&
		(!pathname.startsWith('/docs/') || pathname.endsWith('.md') || pathname === '/docs/search.json')
	)
}

export function isPublicDocs(): boolean {
	return config.publicDocs
}

/**
 * Who may read the documentation. `SOUSVIDE_PUBLIC_DOCS=true` opens it to everyone, signed out included, whatever
 * the access mode. Otherwise admins only: signed-out visitors must sign in, and everyone else gets a 404
 * so the page's existence isn't revealed.
 */
export function docsAccess(
	user: User | null,
	publicDocs = isPublicDocs(),
): 'allow' | 'sign-in' | 'not-found' {
	if (publicDocs || isAdmin(user)) {
		return 'allow'
	}

	return user === null ? 'sign-in' : 'not-found'
}

/**
 * `'private'` for responses on a documentation path that exist only because the viewer is an admin, so a
 * shared cache or proxy can't hand them to someone else; null when the docs are public or the path isn't one.
 */
export function docsCachePolicy(pathname: string, publicDocs = isPublicDocs()): 'private' | null {
	return isDocsPath(pathname) && !publicDocs ? 'private' : null
}

/**
 * The response that stops a request for a documentation path, or null to serve it. Every docs route and
 * the middleware call this, so there is one answer. Other paths always return null.
 */
export function docsDenial({
	request,
	url,
	user,
	publicDocs = isPublicDocs(),
}: {
	request: Request
	url: URL
	user: User | null
	publicDocs?: boolean
}): Response | null {
	if (!isDocsPath(url.pathname)) {
		return null
	}

	const access = docsAccess(user, publicDocs)

	if (access === 'allow') {
		return null
	}

	const headers = { 'Cache-Control': 'no-store' }

	if (access === 'not-found') {
		return new Response('not found', { status: 404, headers })
	}

	const isPage =
		(request.method === 'GET' || request.method === 'HEAD') && !isDocsMachinePath(url.pathname)

	return isPage
		? new Response(null, { status: 302, headers: { Location: signInUrl(url), ...headers } })
		: new Response('sign in', { status: 401, headers })
}

/**
 * The response for a request the instance doesn't serve, or null to let it through: the documentation
 * rules for its own paths (`docsDenial`), the anonymous rules for everything else. Used by the middleware.
 */
export function requestDenial({
	request,
	url,
	user,
	publicMode = isPublicMode(),
	publicDocs = isPublicDocs(),
}: {
	request: Request
	url: URL
	user: User | null
	publicMode?: boolean
	publicDocs?: boolean
}): Response | null {
	return isDocsPath(url.pathname)
		? docsDenial({ request, url, user, publicDocs })
		: anonymousDenial({ request, url, user, publicMode })
}
