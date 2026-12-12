import { type } from 'arktype'

import { logFailedSignIn } from './auth'
import { engine, engineOwnsAny } from './engine'
import { type EngineCallOptions, MAX_BODY_BYTES, notFound } from './engine-calls'
import { parseJson } from './http'
import { checkLimits, ipKey, LIMITS, type Rule } from './limits'
import { reserveSignInAttempt, type SignInBackoff } from './signin-backoff'

/*
 * The engine's calls into this process that spend what this process counts: the limit buckets a
 * Bun route shares with an engine route, and the sign-in backoff (`engine/src/api/limits.rs`).
 * Like `engine-calls.ts`, each answers only the engine's own requests.
 */

const limitsBody = type({ checks: type(['string', 'string', 'string']).array() })

/** A sign-in the engine checked: the normalized username, the client's IP, and what the check found. */
const signInAttemptBody = type({
	username: 'string <= 64',
	ip: 'string <= 64',
	outcome: "'ok' | 'failed' | 'busy'",
})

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
