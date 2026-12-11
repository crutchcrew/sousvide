import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { appSessionResponse, noStore } from '../../../../server/auth/app-session-response'
import { attemptSignIn } from '../../../../server/auth/attempt'
import { openAppSession } from '../../../../server/auth/session'
import { tokenService } from '../../../../server/auth/token-service'
import { HttpError, parseJson, route } from '../../../../server/http'
import { tooManyRequests } from '../../../../server/limits'
import { PASSWORD_BUSY_RETRY_AFTER } from '../../../../server/password-work'
import { toUser } from '../../../../server/user'

const signInBody = type({
	username: 'string',
	password: 'string',
	client: "'ios' | 'tvos'",
	'deviceName?': 'string <= 64',
	'appVersion?': 'string <= 32',
}).onUndeclaredKey('delete')

/** `GET /api/auth/sessions`: the signed-in devices, newest activity first, with the caller's own marked. */
export const GET: APIRoute = route.authorized('user', ({ user, locals }) =>
	noStore(
		Response.json({
			sessions: tokenService
				.listSessions(user.id)
				.map(({ id, client, deviceName, userAgent, createdAt, lastUsedAt, expiresAt }) => ({
					id,
					client,
					deviceName,
					userAgent,
					createdAt,
					lastUsedAt,
					expiresAt,
					current: id === locals.sessionId,
				})),
		}),
	),
)

/**
 * `POST /api/auth/sessions`: signs the app in. The IP and account limits and the backoff are the
 * sign-in form's, so guessing a password costs the same here as there.
 */
export const POST: APIRoute = route.public(async ({ request, clientAddress }) => {
	const body = await parseJson(request, signInBody, { maxBytes: 2048 })

	const result = await attemptSignIn({
		request,
		clientAddress,
		username: body.username,
		password: body.password,
	})

	if (result.status === 'limited') {
		return noStore(tooManyRequests(result.retryAfter))
	}

	if (result.status === 'busy') {
		return noStore(
			Response.json(
				{ error: { code: 'SERVER_BUSY', message: 'Too many sign-ins at once. Try again shortly' } },
				{ status: 503, headers: { 'Retry-After': String(PASSWORD_BUSY_RETRY_AFTER) } },
			),
		)
	}

	if (result.status === 'invalid') {
		throw new HttpError(401, 'INVALID_CREDENTIALS', 'Wrong username or password')
	}

	const session = await openAppSession(result.user.id, request.headers.get('user-agent'), {
		client: body.client,
		deviceName: body.deviceName,
		appVersion: body.appVersion,
	})

	return appSessionResponse(session, toUser(result.user), 201)
})
