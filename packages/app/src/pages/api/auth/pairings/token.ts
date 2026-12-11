import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { appSessionResponse, noStore } from '../../../../server/auth/app-session-response'
import { pairings } from '../../../../server/auth/pairings'
import { loadUser, openAppSession } from '../../../../server/auth/session'
import { HttpError, parseJson, route } from '../../../../server/http'

const tokenBody = type({ deviceCode: '0 < string <= 64' }).onUndeclaredKey('delete')

/**
 * `POST /api/auth/pairings/token`: the TV's poll. Waiting answers 200 with the status; an approval
 * answers the app session once, and the code is gone after that or a denial.
 */
export const POST: APIRoute = route.public(async ({ request }) => {
	const { deviceCode } = await parseJson(request, tokenBody, { maxBytes: 1024 })
	const result = pairings.poll(deviceCode)

	switch (result.status) {
		case 'pending':
		case 'opened': {
			return noStore(Response.json({ status: result.status }))
		}

		case 'slow-down': {
			return noStore(
				Response.json(
					{ error: { code: 'SLOW_DOWN', message: 'Polling too often. Wait the interval' } },
					{ status: 429, headers: { 'Retry-After': String(result.retryAfter) } },
				),
			)
		}

		case 'denied': {
			throw new HttpError(403, 'PAIRING_DENIED', 'Sign-in was declined on the phone')
		}

		case 'approved': {
			const user = loadUser(result.userId)

			// The account was deleted between the approval and this poll.
			if (user === null) {
				break
			}

			const session = await openAppSession(
				user.id,
				request.headers.get('user-agent'),
				result.device,
			)

			return appSessionResponse(session, user, 201)
		}

		case 'expired': {
			break
		}

		default: {
			throw new Error('Unhandled poll result')
		}
	}

	throw new HttpError(410, 'PAIRING_EXPIRED', 'This code has expired. Get a new one')
})
