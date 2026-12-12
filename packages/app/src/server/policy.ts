/**
 * Authorization rules (Stage 2 — LBUX-1).
 *
 * All routes that read or write user-owned data (subscriptions, playlists,
 * imported playlists, settings) must go through this module.
 *
 * Instance access mode (SOUSVIDE_ACCESS env var):
 * - `private` (default): a signed-in user is required for everything except auth pages.
 * - `public`: anonymous browsing is allowed.
 *
 * Playlist sharing rules:
 * - private: owner only (404 for anyone else, even when authenticated).
 * - unlisted: viewable by anyone with the link. Anonymous access only when
 *   the instance is in public mode; private-mode instances require sign-in.
 * - public: same as unlisted (anonymous access gated on public mode).
 *
 * Responses use 404, not 403, so resource IDs never leak to unauthenticated users.
 */

import { TOKEN_FREE_PATHS } from './auth/bearer'
import { signInUrl } from './auth/next-path'
import { apiUnauthenticated, needsChallenge } from './auth/unauthenticated'
import { config } from './config'
import { INVIDIOUS_JSON } from './invidious/http'
import type { User } from './user'

/**
 * Returns true when the instance is configured for public (anonymous) access.
 * Defaults to `true` so dev instances work without any env var.
 */
export function isPublicMode(): boolean {
	return config.public
}

/** True when `user` must sign in first: the instance is private and nobody is signed in. */
export function needsSignIn(user: User | null, publicMode = config.public): boolean {
	return !publicMode && !user
}

// Public files bypass middleware in the adapter; prerendered pages are skipped.
// Together with this list, those make up the full anonymous surface in private mode.
const OPEN_PATHS = new Set([
	'/signin',
	'/signup',
	'/signout',
	// The apps sign in, register, refresh, pair a TV and read the instance settings before they hold a token.
	...TOKEN_FREE_PATHS,
	'/api/instance',
	// The engine's reports (`pages/api/engine/`), which answer 404 to anything but the engine itself.
	'/api/engine/po-token-ignored',
	'/api/engine/invalidate',
	'/api/engine/limits',
	'/api/engine/signin-attempt',
	// The not-found page is what a rewrite renders for an address nobody serves; it holds nothing private.
	'/404',
	'/healthz',
	'/readyz',
	'/manifest.webmanifest',
	'/apple-touch-icon.png',
	'/icon-192.png',
	'/icon-512.png',
	'/icon-maskable-512.png',
	'/social-preview.png',
])

/* Invidious-compatible entry points that must work before any sign-in (client login and the stats probe). */
const INVIDIOUS_OPEN_PATHS = new Set(['/login', '/api/v1/stats'])

const OPEN_PREFIXES = ['/_astro/', '/favicon']

/* Media handlers verify their signature before fetching upstream, including in private mode. */
const INVIDIOUS_MEDIA_PATH =
	/^(?:\/videoplayback|\/vi\/[^/]+\/[^/]+|\/(?:ggpht|sb)\/.+|\/api\/manifest\/dash\/id\/[\w-]{11}\/\d{1,12}\/[\w-]{43}|\/api\/manifest\/hls_variant\/.+)$/u

/** Signed AirPlay receiver URLs: the Apple TV has no cookie, the signature in the path is the credential (features/player/server/airplay.ts). */
const AIRPLAY_PATH = /^\/player\/[\w-]{11}\/airplay\/\d{1,12}\/[\w-]{43}\/[^/]+$/u

const PROTECTED_RESOURCE_PREFIXES = [
	'/api/',
	'/player/',
	'/img/',
	'/avatars/',
	'/_server-islands/',
	'/partials/',
]

function isOpenPath(requested: string): boolean {
	const pathname =
		requested.length > 1 && requested.endsWith('/') ? requested.slice(0, -1) : requested

	return (
		OPEN_PATHS.has(pathname) ||
		INVIDIOUS_OPEN_PATHS.has(pathname) ||
		OPEN_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
		AIRPLAY_PATH.test(pathname) ||
		INVIDIOUS_MEDIA_PATH.test(pathname)
	)
}

/**
 * The response for an anonymous request the instance doesn't serve, or null to let it through.
 * Pages redirect to sign-in; APIs, the player proxy, images and non-GET requests get 401, with a challenge on the API, image and player routes.
 */
export function anonymousDenial({
	request,
	url,
	user,
	publicMode = isPublicMode(),
	invidiousApi = config.invidiousApi,
}: {
	request: Request
	url: URL
	user: User | null
	publicMode?: boolean
	invidiousApi?: boolean
}): Response | null {
	if (
		url.pathname === '/api/v1' ||
		url.pathname.startsWith('/api/v1/') ||
		url.pathname.startsWith('/companion/api/v1/')
	) {
		if (!invidiousApi) {
			return Response.json({ error: 'Not found' }, { ...INVIDIOUS_JSON, status: 404 })
		}

		if (request.method === 'OPTIONS') {
			return null
		}

		if (needsSignIn(user, publicMode) && !isOpenPath(url.pathname)) {
			return Response.json(
				{
					error: url.pathname.startsWith('/api/v1/auth/')
						? 'Request must be authenticated'
						: 'Sign in required',
				},
				{ ...INVIDIOUS_JSON, status: 403 },
			)
		}
	}

	if (
		request.method === 'OPTIONS' &&
		/^\/api\/manifest\/dash\/id\/[\w-]{11}$/u.test(url.pathname)
	) {
		return null
	}

	if (!needsSignIn(user, publicMode) || isOpenPath(url.pathname)) {
		return null
	}

	const isPage =
		(request.method === 'GET' || request.method === 'HEAD') &&
		!PROTECTED_RESOURCE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))

	if (isPage) {
		return new Response(null, {
			status: 302,
			headers: { Location: signInUrl(url), 'Cache-Control': 'no-store' },
		})
	}

	if (needsChallenge(url.pathname)) {
		return apiUnauthenticated(request, url)
	}

	return new Response('sign in', { status: 401, headers: { 'Cache-Control': 'no-store' } })
}
