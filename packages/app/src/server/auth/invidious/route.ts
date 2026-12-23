import { INVIDIOUS_JSON, invidiousLimited, invidiousRoute } from '../../invidious/http'
import type { RouteOptions } from '../../route-options'
import type { User } from '../../user'
import { scopeIncludesScope } from './scopes'

type ApiToken = { id: string; scopes: string[] } | null | undefined

/** Whether a token's scope covers a subject, both `METHOD:path`. */
type ScopeMatcher = (scope: string, subject: string) => boolean

export interface AuthContext {
	request: Request
	url: URL
	params: Record<string, string | undefined>
	locals: { user: User | null; apiToken?: ApiToken }
}

/**
 * Whether the request's credential may act on `subject`, a `METHOD:path` below `/api/v1/auth/`.
 * A cookie session and Basic carry no token and cover everything. `covers` replaces the matching of
 * upstream's scopes for a route that is stricter.
 */
export function credentialCovers(
	apiToken: ApiToken,
	subject: string,
	covers: ScopeMatcher = scopeIncludesScope,
): boolean {
	return (
		apiToken === undefined ||
		apiToken === null ||
		apiToken.scopes.some((scope) => covers(scope, subject))
	)
}

/* Everything under `/api/v1/auth/` is personal, so every response is `no-store`, the refusals too. */
const PERSONAL = { access: 'open', noStore: true } as const

/**
 * Wraps a route under `/api/v1/auth/`. A declared `limit` is spent after the identity and scope
 * checks: a request they refuse costs nothing, as on a native `route.authorized`. A route stricter
 * about scopes passes its own `covers`: judged from the path instead, `%65xport/` would get around it.
 */
export function invidiousAuthRoute<C extends AuthContext>(
	handler: (ctx: C & { user: User }) => Response | Promise<Response>,
	options: Pick<RouteOptions, 'limit'> & { covers?: ScopeMatcher } = {},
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

		if (!credentialCovers(ctx.locals.apiToken, subject, options.covers)) {
			return Response.json({ error: 'Invalid scope' }, { ...INVIDIOUS_JSON, status: 403 })
		}

		return invidiousLimited(options.limit, ctx) ?? handler(Object.assign(ctx, { user }))
	})
}
