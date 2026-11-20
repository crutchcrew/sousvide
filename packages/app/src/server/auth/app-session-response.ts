import { json } from '../http'
import { publicUser, type User } from '../user'
import type { AppSession } from './session'

/** Auth responses carry credentials or reveal account state, so no cache may keep them. */
export function noStore(response: Response): Response {
	response.headers.set('Cache-Control', 'no-store')

	return response
}

/**
 * The body every app sign-in, registration and refresh answers with. The tokens travel in JSON and
 * never in a cookie, and no cache may keep them.
 */
export function appSessionResponse(session: AppSession, user: User, status: 200 | 201): Response {
	return noStore(
		json(
			{
				accessToken: session.accessToken,
				tokenType: 'Bearer',
				expiresIn: session.expiresIn,
				refreshToken: session.refreshToken,
				refreshExpiresAt: session.refreshExpiresAt.toISOString(),
				session: { id: session.sessionId },
				user: publicUser(user),
			},
			status,
		),
	)
}
