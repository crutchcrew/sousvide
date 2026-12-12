import { invariant } from '@crutchcrew/invariant'
import type { APIContext, MiddlewareNext } from 'astro'
import { defineMiddleware } from 'astro:middleware'

import { anonymousBudgetDenial } from './server/anonymous-budget'
import { routeOrApiNotFound } from './server/api-not-found'
import { syncAppearanceCookies } from './server/appearance'
import { bearerCsrfExempt, carriesBearer, isBearerPath, resolveBearer } from './server/auth/bearer'
import { secureConsentResponse } from './server/auth/invidious/consent-headers'
import { isCompatPath, resolveCredentials } from './server/auth/invidious/credentials'
import { foreignPairCodeRedirect } from './server/auth/pairing-code'
import { resolveSession } from './server/auth/session'
import { bearerChallenge } from './server/auth/unauthenticated'
import { getYoutubeRequestCount } from './server/cache'
import { closedResponse } from './server/client-address'
import { compressResponse } from './server/compression'
import { config } from './server/config'
import { checkCsrf, csrfExempt, siteOrigin } from './server/csrf'
import { docsCachePolicy, requestDenial } from './server/docs-access'
import { engine } from './server/engine'
import { INVIDIOUS_JSON } from './server/invidious/http'
import './bootstrap'
import './jobs'
import './server/jobs'
import { beginRequest, endRequest, isDraining } from './server/lifecycle'
import { countedOnce } from './server/limits'
import { counter, histogram } from './server/metrics'
import { applyNoStore } from './server/route-options'

const requests = counter('http_requests_total', 'HTTP requests by route, method and status')

const duration = histogram('http_request_duration_seconds', 'HTTP response duration by route')

export function upgradeInsecureRequests(csp: string, https = config.https): string {
	if (
		!https ||
		csp.split(';').some((directive) => directive.trim() === 'upgrade-insecure-requests')
	) {
		return csp
	}

	const policy = csp.replace(/[;\s]+$/u, '')

	return policy === '' ? csp : `${policy}; upgrade-insecure-requests`
}

function isStaticAsset(pathname: string): boolean {
	return pathname.startsWith('/_astro/') || pathname.startsWith('/favicon')
}

function isHtmlPageRequest({ request, url }: APIContext): boolean {
	const accept = request.headers.get('Accept') ?? ''

	return (
		request.method === 'GET' &&
		accept.includes('text/html') &&
		!accept.includes('json') &&
		!isStaticAsset(url.pathname) &&
		!['/api/', '/player/', '/img/', '/avatars/', '/_server-islands/', '/partials/'].some((prefix) =>
			url.pathname.startsWith(prefix),
		)
	)
}

/* A signed-out call that a route itself refuses (public instances) still tells the app how to recover. */
function challengeUnauthenticated({ request, url, locals }: APIContext, response: Response): void {
	if (
		response.status === 401 &&
		isBearerPath(url.pathname) &&
		!response.headers.has('WWW-Authenticate')
	) {
		response.headers.set(
			'WWW-Authenticate',
			bearerChallenge(request, url.pathname, locals.user !== null),
		)
	}
}

function syncPageAppearance(context: APIContext, response: Response): void {
	if (
		isHtmlPageRequest(context) &&
		(response.headers.get('Content-Type') ?? '').includes('text/html')
	) {
		syncAppearanceCookies(context.locals.user, context.cookies)
	}
}

/*
 * Documentation shown only because the viewer is an admin must not be kept by a shared cache. A hidden
 * page is a plain 404 and carries nothing a real 404 lacks.
 */
function keepAdminDocsPrivate({ url }: APIContext, response: Response, hidden: boolean): void {
	const policy = docsCachePolicy(url.pathname)

	if (policy !== null && !hidden) {
		response.headers.set('Cache-Control', policy)
	}
}

/** The response that stops a request (documentation rules, a private instance, or the anonymous page budget), if any. */
function anonymousGate(context: APIContext): Response | null {
	const { request, url, locals, clientAddress } = context
	const input = { request, url, user: locals.user }

	return requestDenial(input) ?? anonymousBudgetDenial({ ...input, clientAddress })
}

async function initializeBearerIdentity(context: APIContext): Promise<void> {
	const bearer = await resolveBearer(context.request)
	const resolved = bearer === 'invalid' ? null : bearer

	context.locals.user = resolved?.user ?? null
	context.locals.sessionId = resolved?.sessionId ?? null
	context.locals.apiToken = null
	context.locals.credential = resolved ? 'bearer' : null
}

async function initializeIdentity(context: APIContext): Promise<void> {
	// A bearer header suppresses the cookie fallback, valid or not, so a stale token never rides a cookie.
	if (carriesBearer(context.request, context.url.pathname)) {
		await initializeBearerIdentity(context)

		return
	}

	// Explicit compat credentials suppress browser-session fallback, including when invalid.
	const credentials = isCompatPath(context.url.pathname)
		? await resolveCredentials(context.request, context.clientAddress)
		: null

	const session =
		context.isPrerendered ||
		isStaticAsset(context.url.pathname) ||
		['/login', '/login/'].includes(context.url.pathname) ||
		credentials?.present === true
			? null
			: await resolveSession(context.cookies)

	context.locals.user = credentials?.present === true ? credentials.user : (session?.user ?? null)
	context.locals.sessionId = session?.sessionId ?? null
	context.locals.apiToken = credentials?.apiToken ?? null
	context.locals.credential = session ? 'cookie' : null
}

/**
 * Resolves the session into `locals.user`, then sets privacy headers. Astro applies the CSP to
 * rendered documents, where it can include the script hashes required by each page.
 */
async function handle(context: APIContext, next: MiddlewareNext): Promise<Response> {
	// Scrapes authenticate in their endpoint, without session lookups or CSRF handling.
	if (context.routePattern === '/metrics') {
		return next()
	}

	// CSRF check runs before any session or DB work — reject cross-origin writes immediately.
	if (
		!context.isPrerendered &&
		!(config.invidiousApi && csrfExempt(context.request, context.url.pathname)) &&
		!bearerCsrfExempt(context.request, context.url.pathname)
	) {
		const csrfError = checkCsrf(context.request, siteOrigin(context.request))

		if (csrfError) {
			return csrfError
		}
	}

	await initializeIdentity(context)

	// Private instances serve nothing to anonymous visitors beyond sign-in and static assets.
	const denial = context.isPrerendered ? null : anonymousGate(context)

	// A hidden page must look like any address the instance doesn't serve, so it gets the same 404 page,
	// and below the same headers. Every other denial is final.
	if (denial !== null && denial.status !== 404) {
		return denial
	}

	// Per-request YouTube request count, at debug level in production too — the number that should
	// be 0 once every channel/video a page touches is warm in the DB.
	const requestsBefore = getYoutubeRequestCount()

	const response = await routeOrApiNotFound(context, async () => {
		const routed = await (denial === null ? next() : next('/404'))

		return routed
	})

	keepAdminDocsPrivate(context, response, denial !== null)

	challengeUnauthenticated(context, response)
	syncPageAppearance(context, response)

	invariant.debug(
		`[youtube] ${context.request.method} ${context.url.pathname}: ${getYoutubeRequestCount() - requestsBefore} YouTube requests`,
	)
	// Not "no-referrer": that makes browsers send `Origin: null` on form posts, which Astro's CSRF
	// check rejects. "same-origin" still sends nothing to other sites.
	response.headers.set('Referrer-Policy', 'same-origin')
	response.headers.set('Permissions-Policy', 'interest-cohort=(), browsing-topics=()')
	response.headers.set('X-Content-Type-Options', 'nosniff')

	if (config.hsts !== undefined) {
		response.headers.set('Strict-Transport-Security', config.hsts)
	}

	// Astro adds the page policy from astro.config.ts, which is fixed at build time, so the runtime
	// HTTPS directive is appended to the finished header.
	const csp = response.headers.get('Content-Security-Policy')

	if (csp !== null) {
		response.headers.set('Content-Security-Policy', upgradeInsecureRequests(csp))
	}

	// Prevents a page opened in a new tab from holding a reference back to its opener, which could
	// otherwise be used to redirect the opener to a phishing page.
	response.headers.set('Cross-Origin-Opener-Policy', 'same-origin')
	secureConsentResponse(response, context.url.pathname)
	// Proxy and image routes serve resources that should not be loadable cross-origin — setting
	// CORP here avoids Spectre-style side-channel reads of the response bytes.
	const { pathname } = context.url

	if (
		pathname.startsWith('/player/proxy/') ||
		pathname.startsWith('/img/') ||
		pathname.startsWith('/avatars/')
	) {
		response.headers.set('Cross-Origin-Resource-Policy', 'same-origin')
	}

	// Last, so every header set above is copied onto the compressed response.
	return compressResponse(context.request, response, pathname)
}

/** Counts in-flight requests for graceful shutdown (`server/lifecycle.ts`) and refuses new ones while draining. */
export const onRequest = defineMiddleware(async (context, next) => {
	const startedAt = performance.now()
	let status = 500

	try {
		const served =
			closedResponse(context) ?? foreignPairCodeRedirect(context) ?? (await serve(context, next))

		/* `/api/v1/auth/*` is personal whoever answers: its route, or one of the refusals above it. */
		const response = context.url.pathname.startsWith('/api/v1/auth/')
			? applyNoStore(served, { noStore: true })
			: served

		// oxlint-disable-next-line eslint/prefer-destructuring
		status = response.status

		return response
	} finally {
		// The engine counts its own health checks; its probes of this server would count them twice
		if (
			!context.isPrerendered &&
			context.routePattern !== '/metrics' &&
			!engine.isEngineProbe(context.request)
		) {
			const route = context.routePattern || 'unmatched'
			requests.inc(1, { route, method: context.request.method, status: String(status) })
			duration.observe((performance.now() - startedAt) / 1000, { route })
		}
	}
})

async function serve(context: APIContext, next: MiddlewareNext): Promise<Response> {
	if (isDraining()) {
		return new Response('degraded\n', {
			status: 503,
			headers: {
				'Retry-After': '5',
				Connection: 'close',
				'Cache-Control': 'no-store',
				'Content-Type': 'text/plain; charset=utf-8',
			},
		})
	}

	/* Disabled compatibility paths stay JSON 404 even for writes rejected by CSRF. */
	if (
		!config.invidiousApi &&
		(context.url.pathname === '/api/v1' ||
			context.url.pathname.startsWith('/api/v1/') ||
			['/login', '/login/', '/authorize_token', '/authorize_token/'].includes(context.url.pathname))
	) {
		return Response.json({ error: 'Not found' }, { ...INVIDIOUS_JSON, status: 404 })
	}

	beginRequest()

	try {
		return await countedOnce(context.request, async () => handle(context, next))
	} finally {
		// Streamed bodies can outlive next(); counting until the response is returned is enough to
		// let page renders and API calls finish.
		endRequest()
	}
}
