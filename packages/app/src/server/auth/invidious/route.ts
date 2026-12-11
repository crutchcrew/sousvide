import { INVIDIOUS_JSON, invidiousLimited, invidiousRoute } from '../../invidious/http'
import type { RouteOptions } from '../../route-options'
import type { User } from '../../user'
import { scopeIncludesScope } from './scopes'

type ApiToken = { id: string; scopes: string[] } | null | undefined

export interface AuthContext {
	request: Request
	url: URL
	params: Record<string, string | undefined>
	locals: { user: User | null; apiToken?: ApiToken }
}

/**
 * Whether the request's credential may act on `subject`, a `METHOD:path` below `/api/v1/auth/`.
 * A cookie session and Basic carry no token and cover everything.
 */
export function credentialCovers(apiToken: ApiToken, subject: string): boolean {
	return (
		apiToken === undefined ||
		apiToken === null ||
		apiToken.scopes.some((scope) => scopeIncludesScope(scope, subject))
	)
}

/* Everything under `/api/v1/auth/` is personal, so every response is `no-store`, the refusals too. */
const PERSONAL = { access: 'open', noStore: true } as const

/**
 * Wraps a route under `/api/v1/auth/`. A declared `limit` is spent after the identity and scope
 * checks: a request they refuse costs nothing, as on a native `route.authorized`.
 */
export function invidiousAuthRoute<C extends AuthContext>(
	handler: (ctx: C & { user: User }) => Response | Promise<Response>,
	options: Pick<RouteOptions, 'limit'> = {},
): (ctx: C, enabled?: boolean, publicMode?: boolean) => Promise<Response> {
	return invidiousRoute(PERSONAL, (ctx: C): Response | Promise<Response> => {
		const { user } = ctx.locals

		if (user === null) {
			return Response.json(
				{ error: 'Request must be authenticated' },
				{ ...INVIDIOUS_JSON, status: 403 },
			)
		}

		const subject = `${ctx.request.method}:${ctx.url.pathname.slice('/api/v1/auth/'.length)}`

		if (!credentialCovers(ctx.locals.apiToken, subject)) {
			return Response.json({ error: 'Invalid scope' }, { ...INVIDIOUS_JSON, status: 403 })
		}

		return invidiousLimited(options.limit, ctx) ?? handler(Object.assign(ctx, { user }))
	})
}
