import { docsCachePolicy } from './docs-access'

function isHtml(response: Response): boolean {
	return (response.headers.get('Content-Type') ?? '').includes('text/html')
}

/**
 * Sets the cache policy of a routed response. Documentation shown only because the viewer is an admin
 * must not be kept by a shared cache; a hidden page is a plain 404 and carries nothing a real 404 lacks.
 * Any other rendered page or fragment carries its viewer: their account, history and feed when signed
 * in, their scheme and sidebar cookies when not. No cache may keep one for another request, unless the
 * route set its own policy. `no-store` already rules out every cache, so `private` would add nothing.
 */
export function applyPageCachePolicy(pathname: string, response: Response, hidden: boolean): void {
	if (response.headers.get('Cache-Control') === 'no-store') {
		return
	}

	const docsPolicy = docsCachePolicy(pathname)

	if (docsPolicy !== null && !hidden) {
		response.headers.set('Cache-Control', docsPolicy)
	} else if (
		!response.headers.has('Cache-Control') &&
		(pathname.startsWith('/partials/') || isHtml(response))
	) {
		response.headers.set('Cache-Control', 'no-store')
	}
}
