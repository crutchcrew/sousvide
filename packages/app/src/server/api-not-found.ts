import type { ErrorBody } from './http-error'

/** `/api/*` but the Invidious-compatible `/api/v1/*`, which has its own catch-all and error shape. */
function isNativeApiPath(pathname: string): boolean {
	return (
		(pathname === '/api' || pathname.startsWith('/api/')) &&
		pathname !== '/api/v1' &&
		!pathname.startsWith('/api/v1/')
	)
}

function notFound(): Response {
	return Response.json({ error: { code: 'NOT_FOUND', message: 'Not found' } } satisfies ErrorBody, {
		status: 404,
	})
}

/**
 * Runs the route, and answers the error envelope where the native API has none. Astro renders the
 * HTML not-found page (350 kB) in two cases, and an API client reads JSON in both:
 * - no route matches the path: the middleware then runs for the not-found page (`/404`), which is
 *   not rendered at all;
 * - the matched route has no handler for the method: Astro answers a 404 with no body and no
 *   header, to replace with that page. The middleware cannot see which 404 a route wrote itself,
 *   so one with any header is the route's and stays; the routes here answer JSON or `no-store`.
 *
 * The caller runs its CSRF check and sign-in gate first, so neither answer changes.
 */
export async function routeOrApiNotFound(
	{ url, routePattern }: { url: URL; routePattern: string },
	run: () => Promise<Response>,
): Promise<Response> {
	if (!isNativeApiPath(url.pathname)) {
		return run()
	}

	if (routePattern === '/404') {
		return notFound()
	}

	const response = await run()

	const bare = response.body === null && [...response.headers].length === 0

	return response.status === 404 && bare ? notFound() : response
}
