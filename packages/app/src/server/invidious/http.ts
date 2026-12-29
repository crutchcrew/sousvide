import { invariant } from '@crutchcrew/invariant'

import { config } from '../config'
import { HttpError } from '../http'
import { applyNoStore, limitRetryAfter, type RouteLimit, type RouteOptions } from '../route-options'
import type { User } from '../user'

interface InvidiousContext {
	url?: URL
	request?: Request
	/** Read only by a limit keyed by IP. */
	clientAddress?: string
	locals: { user: User | null }
}

export interface InvidiousRouteContext<Param extends string = never> {
	request: Request
	url: URL
	params: Partial<Record<Param, string>>
	locals: { user: User | null }
}

export function invidiousUser(ctx: InvidiousContext): User | null {
	return ctx.locals.user
}

/** The init for every Invidious JSON answer: upstream's content type, open to any origin. Spread it to add a status. */
export const INVIDIOUS_JSON = {
	headers: {
		'Content-Type': 'application/json; charset=utf-8',
		'Access-Control-Allow-Origin': '*',
	},
} as const satisfies ResponseInit

export function invidiousOptions(_ctx: InvidiousContext, enabled = config.invidiousApi): Response {
	return enabled
		? new Response(null, {
				status: 204,
				headers: {
					'Access-Control-Allow-Origin': '*',
					'Access-Control-Allow-Methods': 'GET, POST, DELETE, PATCH, OPTIONS',
					'Access-Control-Allow-Headers': 'Authorization, Content-Type',
					'Access-Control-Max-Age': '86400',
				},
			})
		: Response.json({ error: 'Not found' }, { ...INVIDIOUS_JSON, status: 404 })
}

/**
 * Spends a declared limit. An empty bucket answers the 429 in upstream's error shape, with the
 * `Retry-After` the native API sends; null lets the request go ahead.
 */
export function invidiousLimited(
	limit: RouteLimit | undefined,
	ctx: InvidiousContext,
): Response | null {
	const retryAfter = limitRetryAfter(limit, ctx)

	if (retryAfter === null) {
		return null
	}

	const response = Response.json(
		{ error: 'Too many requests. Try again later' },
		{ ...INVIDIOUS_JSON, status: 429 },
	)

	response.headers.set('Retry-After', `${retryAfter}`)

	return response
}

/**
 * Wraps an Invidious route. `access` says who may call it; `limit` and `noStore` are the options
 * `route` takes in `server/http.ts`: the limit is spent after the access check, and `noStore` marks
 * every response.
 */
export function invidiousRoute<C extends InvidiousContext>(
	options: { access: 'open' | 'instance' } & RouteOptions,
	handler: (ctx: C) => Response | Promise<Response>,
): (ctx: C, enabled?: boolean, publicMode?: boolean) => Promise<Response> {
	async function run(ctx: C, enabled: boolean, publicMode: boolean): Promise<Response> {
		if (!enabled) {
			return Response.json({ error: 'Not found' }, { ...INVIDIOUS_JSON, status: 404 })
		}

		if (options.access === 'instance' && !publicMode && invidiousUser(ctx) === null) {
			return Response.json({ error: 'Sign in required' }, { ...INVIDIOUS_JSON, status: 403 })
		}

		try {
			const response = invidiousLimited(options.limit, ctx) ?? (await handler(ctx))
			/* Redirect responses can have immutable headers; copy them before adding CORS. */
			const headers = new Headers(response.headers)
			headers.set('Access-Control-Allow-Origin', '*')

			return new Response(response.body, {
				status: response.status,
				statusText: response.statusText,
				headers,
			})
		} catch (error) {
			if (error instanceof HttpError) {
				return Response.json({ error: error.message }, { ...INVIDIOUS_JSON, status: error.status })
			}

			invariant.error('[invidious]', error)

			return Response.json({ error: 'Internal server error' }, { ...INVIDIOUS_JSON, status: 500 })
		}
	}

	return async (ctx, enabled = config.invidiousApi, publicMode = config.public) =>
		applyNoStore(await run(ctx, enabled, publicMode), options)
}

/** The answer to a path upstream has no route for. Open, since an unknown path says nothing about the instance. */
export const invidiousNotFound = invidiousRoute({ access: 'open' }, () =>
	Response.json({ error: 'Not found' }, { ...INVIDIOUS_JSON, status: 404 }),
)
