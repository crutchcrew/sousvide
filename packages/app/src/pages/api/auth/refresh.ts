import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { appSessionResponse, noStore } from '../../../server/auth/app-session-response'
import { loadUser } from '../../../server/auth/session'
import { tokenService } from '../../../server/auth/token-service'
import { ACCESS_TTL_SECONDS } from '../../../server/auth/tokens'
import { HttpError, parseJson, route } from '../../../server/http'
import {
	checkLimits,
	clientKey,
	LIMITS,
	subjectGroup,
	tooManyRequests,
} from '../../../server/limits'

const refreshBody = type({ refreshToken: 'string' }).onUndeclaredKey('delete')

/** One body for a token that is unknown, expired, reused or whose user is gone, so a probe learns nothing. */
function invalidRefreshToken(): HttpError {
	return new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Sign in again')
}

/**
 * `POST /api/auth/refresh`: exchanges a refresh token for a new access token and the next refresh
 * token. Never sets a cookie. A token replayed after its rotation revokes the whole session.
 */
export const POST: APIRoute = route.public(async ({ request, clientAddress }) => {
	const retryAfter = checkLimits([
		`ip:${clientKey(request, clientAddress)}:refresh`,
		LIMITS.refresh,
		subjectGroup(null, request, clientAddress),
	])

	if (retryAfter !== null) {
		return noStore(tooManyRequests(retryAfter))
	}

	const { refreshToken } = await parseJson(request, refreshBody, { maxBytes: 1024 })
	const result = await tokenService.rotate(refreshToken)

	if (result.status === 'reuse' || result.status === 'invalid') {
		throw invalidRefreshToken()
	}

	const user = loadUser(result.claims.sub)
	// A replay whose successor can no longer be named (its secret was retired) cannot be answered with a usable token.
	const nextToken = result.refreshToken

	if (!user || nextToken === undefined) {
		throw invalidRefreshToken()
	}

	return appSessionResponse(
		{
			accessToken: await tokenService.signAccess(result.claims),
			expiresIn: ACCESS_TTL_SECONDS,
			refreshToken: nextToken,
			refreshExpiresAt: result.expiresAt,
			sessionId: result.claims.sid,
		},
		user,
		200,
	)
})
