import { parseBasic, sidCookie } from './headers'

/** Headers only: reject cross-site cookie writes before doing any credential or database work. */
export function csrfExempt(request: Request, pathname: string): boolean {
	const api = pathname.startsWith('/api/v1/')
	const authorization = request.headers.get('Authorization') ?? ''

	if (api && /^Bearer(?:\s|$)/iu.test(authorization)) {
		return true
	}

	if (request.headers.has('Origin') || request.headers.has('Sec-Fetch-Site')) {
		return false
	}

	/*
	 * Basic counts only when it parses, as in `resolveCredentials`: a malformed header there leaves
	 * the browser's cookie session in charge, and that needs the check.
	 */
	return (
		pathname === '/login' ||
		(api && (sidCookie(request) !== null || parseBasic(authorization) !== null))
	)
}
