import { config } from '../config'
import type { User } from '../user'
import { invidiousOptions, invidiousRoute } from './http'

export interface MediaContext {
	request: Request
	url: URL
	params: Record<string, string | undefined>
	locals: { user: User | null }
	clientAddress: string
}

export function mediaRoute(
	access: 'open' | 'instance',
	handler: (ctx: MediaContext) => Response | Promise<Response>,
) {
	const wrapped = invidiousRoute({ access }, handler)

	return async (
		ctx: MediaContext,
		enabled = config.invidiousApi,
		publicMode = config.public,
	): Promise<Response> => {
		/* Signed media URLs are minted by the native API too, so they serve whatever the flag says.
		 * Only the unsigned instance routes belong to the Invidious-compatible API. */
		const response = await wrapped(ctx, access === 'open' || enabled, publicMode)
		const headers = new Headers(response.headers)
		headers.set('Access-Control-Allow-Origin', '*')
		headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges')

		if (ctx.request.method === 'HEAD') {
			await response.body?.cancel()
		}

		return new Response(ctx.request.method === 'HEAD' ? null : response.body, {
			status: response.status,
			headers,
		})
	}
}

function preflight(ctx: MediaContext, enabled: boolean): Response {
	const response = invidiousOptions(ctx, enabled)
	response.headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
	response.headers.set('Access-Control-Allow-Headers', 'Range, Authorization')
	response.headers.set(
		'Access-Control-Expose-Headers',
		'Content-Length, Content-Range, Accept-Ranges',
	)

	return response
}

/* Preflight for the signed media routes, which the native API uses whatever the flag says. */
export function mediaOptions(ctx: MediaContext): Response {
	return preflight(ctx, true)
}

/* Preflight for the unsigned instance routes, which only exist with the flag on. */
export function instanceMediaOptions(ctx: MediaContext, enabled = config.invidiousApi): Response {
	return preflight(ctx, enabled)
}
