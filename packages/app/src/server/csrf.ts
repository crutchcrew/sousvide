import { config } from './config'
import { engine, type EngineTrust } from './engine'
import type { ErrorBody } from './http'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Astro only trusts `Host` when it matches `security.allowedDomains`; otherwise it uses localhost.
 * A forged cross-site request still carries the victim browser's own `Host`, so it is safe for this
 * same-origin check. Behind a reverse proxy, instances must set `SOUSVIDE_PUBLIC_ORIGIN` to the public URL.
 * Behind sousvide-engine, which may terminate TLS for this plain-HTTP server, the scheme is the one the
 * engine forwards. The parameters can be supplied directly in tests.
 */
export function siteOrigin(
	request: Request,
	publicOrigin: string | null | undefined = config.publicOrigin,
	trust: EngineTrust = engine,
): string {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (publicOrigin) {
		return new URL(publicOrigin).origin
	}

	const url = new URL(request.url)
	const host = request.headers.get('Host') ?? url.host

	return `${trust.forwardedProtocol(request) ?? url.protocol}//${host}`
}

/**
 * Checks whether the request is same-origin. Call before any session or DB work.
 * Returns a 403 Response if the check fails, or null if the request may proceed.
 *
 * Logic (in order):
 * 1. Safe methods (GET/HEAD/OPTIONS) are always allowed.
 * 2. If `Origin` is present, it must match `siteOrigin` exactly.
 * 3. If `Origin` is absent, `Sec-Fetch-Site` must be `same-origin` or `none`
 *    (browser navigation / user-initiated requests).
 * 4. If both are absent, reject — we cannot verify the origin.
 *
 * `Referrer-Policy: same-origin` (set in middleware) ensures browsers always
 * send `Origin` on same-origin form posts, so legitimate requests are not blocked.
 */
// oxlint-disable-next-line eslint/no-shadow
export function checkCsrf(request: Request, siteOrigin: string): Response | null {
	if (SAFE_METHODS.has(request.method)) {
		return null
	}

	const origin = request.headers.get('Origin')

	if (origin !== null) {
		if (origin === siteOrigin) {
			return null
		}

		return csrfError('Cross-origin request rejected')
	}

	const fetchSite = request.headers.get('Sec-Fetch-Site')

	if (fetchSite !== null) {
		if (fetchSite === 'same-origin' || fetchSite === 'none') {
			return null
		}

		return csrfError('Cross-site request rejected')
	}

	return csrfError('Unable to verify request origin')
}

function csrfError(message: string): Response {
	return Response.json({ error: { code: 'CSRF', message } } satisfies ErrorBody, { status: 403 })
}

export { csrfExempt } from './auth/invidious/csrf-exempt'
