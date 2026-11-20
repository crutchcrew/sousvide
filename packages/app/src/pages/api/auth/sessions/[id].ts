import type { APIRoute } from 'astro'

import { endSession } from '../../../../server/auth/session'
import { tokenService } from '../../../../server/auth/token-service'
import { HttpError, route } from '../../../../server/http'

/**
 * `DELETE /api/auth/sessions/<id>`: signs one of the user's devices out. `current` is the caller's own
 * session, which also clears the cookies when the caller is a browser. 204 whether or not it was live.
 */
export const DELETE: APIRoute = route.authorized('user', ({ params, user, locals, cookies }) => {
	if (params.id === 'current') {
		if (locals.credential === 'bearer') {
			// A bearer request never touches cookies, not even to clear them.
			if (locals.sessionId !== null) {
				tokenService.revokeSession(locals.sessionId)
			}
		} else {
			endSession(cookies, locals.sessionId)
		}
	} else if (params.id === undefined || !tokenService.revokeOwnSession(user.id, params.id)) {
		// A session that is not the caller's looks the same as one that never existed.
		throw new HttpError(404, 'NOT_FOUND', 'Session not found')
	}

	return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
})
