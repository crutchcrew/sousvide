import { checkLimits, LIMITS, subjectGroup, subjectKey, type Rule } from './limits'
import type { User } from './user'

/** A rate limit a route declares instead of calling `checkLimits` itself. */
export interface RouteLimit {
	/** The `LIMITS` rule that sizes the bucket. */
	bucket: keyof typeof LIMITS
	/**
	 * Who a request counts against. `user`: the signed-in user, or the client's IP when signed out,
	 * as the search page does. `ip`: the client's IP whoever is signed in, as token refresh does.
	 * `both`: the IP first, then the signed-in user, as a pairing-code lookup does.
	 */
	subject: 'user' | 'ip' | 'both'
	/**
	 * The bucket's name in its key, `bucket` by default. Routes that name the same key share one
	 * bucket; a route that wants the rule's size but tokens of its own names another, as search
	 * suggestions do with `search-suggestions`.
	 */
	key?: string
}

/** What `route.public`, `route.authorized` and `invidiousRoute` let a route declare. */
export interface RouteOptions {
	/** Spent before the handler runs and after the access check; an empty bucket answers 429. */
	limit?: RouteLimit
	/** Marks every response of the route `Cache-Control: no-store`: personal data, errors included. */
	noStore?: boolean
}

/** The slice of a route context a limit reads. Only a limit keyed by IP needs the last two. */
interface LimitContext {
	locals: { user: Pick<User, 'id'> | null }
	request?: Request
	clientAddress?: string
}

type Check = [key: string, rule: Rule, group: string]

/*
 * The address is read only for a check keyed by it: Astro's `clientAddress` getter throws when the
 * adapter has none, and a hand-built context may leave it out. Keys and groups have the shape
 * `subjectKey` and `subjectGroup` give the routes that call `checkLimits` themselves, so a declared
 * limit shares its bucket with them.
 */
function ipCheck(ctx: LimitContext, name: string, rule: Rule): Check {
	const { request, clientAddress } = ctx

	if (request === undefined || clientAddress === undefined) {
		throw new Error('A route limited by IP needs the request and its client address')
	}

	return [
		`${subjectKey(null, request, clientAddress)}:${name}`,
		rule,
		subjectGroup(null, request, clientAddress),
	]
}

function userCheck(user: Pick<User, 'id'>, name: string, rule: Rule): Check {
	return [`user:${user.id}:${name}`, rule, `user:${user.id}`]
}

function limitChecks(limit: RouteLimit, ctx: LimitContext): Check[] {
	const rule = LIMITS[limit.bucket]
	const name = limit.key ?? limit.bucket
	const { user } = ctx.locals

	if (limit.subject === 'ip' || user === null) {
		return [ipCheck(ctx, name, rule)]
	}

	/* The coarser check first, as `checkLimits` asks: a request the IP bucket refuses never spends the user's. */
	return limit.subject === 'both'
		? [ipCheck(ctx, name, rule), userCheck(user, name, rule)]
		: [userCheck(user, name, rule)]
}

/** Spends the route's declared limit: the `Retry-After` seconds when a bucket is empty, else null. */
export function limitRetryAfter(limit: RouteLimit | undefined, ctx: LimitContext): number | null {
	return limit === undefined ? null : checkLimits(...limitChecks(limit, ctx))
}

/**
 * The response with `Cache-Control: no-store` when the route declares `noStore`, replacing any
 * value the handler set. The headers are copied because a redirect's are immutable.
 */
export function applyNoStore(response: Response, options: RouteOptions): Response {
	if (options.noStore !== true) {
		return response
	}

	const headers = new Headers(response.headers)
	headers.set('Cache-Control', 'no-store')

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	})
}
