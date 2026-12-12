import { type } from 'arktype'

import { logFailedSignIn } from './auth'
import { basicAuth } from './auth/invidious/basic-cache'
import { tokenCache } from './auth/invidious/token-cache'
import { pairings } from './auth/pairings'
import { tokenService } from './auth/token-service'
import { userCache } from './auth/user-cache'
import { forgetCached } from './cache'
import { engine, engineOwnsAny, type EngineTrust } from './engine'
import { parseJson } from './http'
import { checkLimits, ipKey, LIMITS, type Rule } from './limits'
import { reserveSignInAttempt, type SignInBackoff } from './signin-backoff'

/*
 * The engine's calls into this process, for the API routes it answers itself (`api:<area>`,
 * `engine/README.md`, "The API routes"). Each answers only the engine's own requests: they carry
 * the per-boot secret and `x-sousvide-probe`, which the engine strips from every request it
 * forwards, so a client can't send one through it.
 */

/** A request names a few dozen caches or limit checks at most. */
const MAX_BODY_BYTES = 64 * 1024

/** What the engine's write made stale here: `engine/src/api/invalidate.rs`, kind for kind. */
const invalidation = type.or(
	{ kind: "'user'", userId: 'string' },
	{ kind: "'session-revoked'", sessionId: 'string', revokedAt: 'number' },
	{ kind: "'api-token'", hash: 'string' },
	{ kind: "'api-tokens-of-user'", userId: 'string' },
	{ kind: "'basic-auth-of-user'", userId: 'string' },
	{ kind: "'pairings-of-user'", userId: 'string' },
	{ kind: "'recommendation-pool'", userId: 'string' },
	{ kind: "'subscription-pool'", userId: 'string' },
	{ kind: "'cached'", key: 'string' },
)

export type Invalidation = typeof invalidation.infer

const invalidateBody = type({ events: invalidation.array() })

const limitsBody = type({ checks: type(['string', 'string', 'string']).array() })

/** A sign-in the engine checked: the normalized username, the client's IP, and what the check found. */
const signInAttemptBody = type({
	username: 'string <= 64',
	ip: 'string <= 64',
	outcome: "'ok' | 'failed' | 'busy'",
})

/** The feed's per-user pools; they live in the feed feature, which the page passes in. */
export interface FeedPools {
	forgetRecommendationPool: (userId: string) => void
	forgetSubscriptionPool: (userId: string) => void
}

export interface EngineCallOptions {
	trust?: Pick<EngineTrust, 'isEngineProbe'>
	/** Whether the engine serves any API area (`api:<area>`). */
	owned?: boolean
}

function notFound(): Response {
	return new Response(null, { status: 404 })
}

/** Drops what one event names. */
export function applyInvalidation(event: Invalidation, pools: FeedPools): void {
	switch (event.kind) {
		case 'user': {
			userCache.delete(event.userId)
			break
		}

		case 'session-revoked': {
			tokenService.rememberRevoked(event.sessionId, event.revokedAt)
			break
		}

		case 'api-token': {
			tokenCache.deleteToken(event.hash)
			break
		}

		case 'api-tokens-of-user': {
			tokenCache.deleteUser(event.userId)
			break
		}

		case 'basic-auth-of-user': {
			basicAuth.deleteUser(event.userId)
			break
		}

		case 'pairings-of-user': {
			pairings.dropApprovedBy(event.userId)
			break
		}

		case 'recommendation-pool': {
			pools.forgetRecommendationPool(event.userId)
			break
		}

		case 'subscription-pool': {
			pools.forgetSubscriptionPool(event.userId)
			break
		}

		case 'cached': {
			forgetCached(event.key)
			break
		}

		default: {
			// SAFETY: the schema admits only the kinds above.
			throw new Error(`Unknown invalidation ${JSON.stringify(event satisfies never)}`)
		}
	}
}

/**
 * `POST /api/engine/invalidate`: `{ events: Invalidation[] }`. The engine posts it after a write it
 * committed and before it answers, so the next request here reads what the engine wrote. 204; an
 * event this process doesn't know is the 400 `INVALID_BODY`, and nothing is applied then.
 */
export async function engineInvalidate(
	request: Request,
	pools: FeedPools,
	{ trust = engine, owned = engineOwnsAny('api:') }: EngineCallOptions = {},
): Promise<Response> {
	if (!owned || !trust.isEngineProbe(request)) {
		return notFound()
	}

	const { events } = await parseJson(request, invalidateBody, { maxBytes: MAX_BODY_BYTES })

	for (const event of events) {
		applyInvalidation(event, pools)
	}

	return new Response(null, { status: 204 })
}

function isLimitName(name: string): name is keyof typeof LIMITS {
	return Object.hasOwn(LIMITS, name)
}

/**
 * `POST /api/engine/limits`: `{ checks: [key, limit name, group][] }`, spent as `checkLimits`
 * spends a route's declared limit. Answers `{ retryAfter }`, null when the request may go ahead.
 * The engine asks here for every bucket a route in this process also spends, so one bucket counts
 * both (`engine/src/api/limits.rs`).
 */
export async function engineLimits(
	request: Request,
	{ trust = engine, owned = engineOwnsAny('api:') }: EngineCallOptions = {},
): Promise<Response> {
	if (!owned || !trust.isEngineProbe(request)) {
		return notFound()
	}

	const body = await parseJson(request, limitsBody, { maxBytes: MAX_BODY_BYTES })
	const checks: [string, Rule, string][] = []

	for (const [key, name, group] of body.checks) {
		if (!isLimitName(name)) {
			return new Response(null, { status: 400 })
		}

		checks.push([key, LIMITS[name], group])
	}

	return Response.json({ retryAfter: checkLimits(...checks) })
}

export interface SignInAttemptOptions extends EngineCallOptions {
	reserve?: SignInBackoff['reserve']
	logFailure?: (ip: string, username: string) => void
}

/**
 * `POST /api/engine/signin-attempt`: `{ username, ip, outcome }`, one password check the engine
 * made (sign-in, password change, account deletion), counted in this process's sign-in backoff,
 * which the sign-in form and Basic auth share. The engine verifies first and reports after, so
 * this reserves and settles the attempt in one step: a locked pair answers `{ retryAfter }` and the
 * engine answers 429 whatever the password was. Otherwise an `ok` resets the pair, a `failed`
 * counts and logs the fail2ban line here, and a `busy` (the engine's password queue was full)
 * counts nothing. Answers `{ retryAfter }`, null when the engine may answer with the outcome.
 */
export async function engineSignInAttempt(
	request: Request,
	{
		trust = engine,
		owned = engineOwnsAny('api:'),
		reserve = reserveSignInAttempt,
		logFailure = logFailedSignIn,
	}: SignInAttemptOptions = {},
): Promise<Response> {
	if (!owned || !trust.isEngineProbe(request)) {
		return notFound()
	}

	const { username, ip, outcome } = await parseJson(request, signInAttemptBody, {
		maxBytes: MAX_BODY_BYTES,
	})

	const attempt = reserve(username, ipKey(ip))

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- The backoff API returns a reservation or seconds.
	if (typeof attempt === 'number') {
		return Response.json({ retryAfter: attempt })
	}

	if (outcome === 'ok') {
		attempt.success()
	} else if (outcome === 'failed') {
		attempt.failure()
		logFailure(ip, username)
	}

	attempt.release()

	return Response.json({ retryAfter: null })
}
