import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { signupErrorMessage } from '../../../lib/signup-errors'
import { appSessionResponse, noStore } from '../../../server/auth/app-session-response'
import { registerAccount } from '../../../server/auth/register'
import { openAppSession } from '../../../server/auth/session'
import { HttpError, parseJson, route } from '../../../server/http'
import { tooManyRequests } from '../../../server/limits'
import { toUser } from '../../../server/user'

const registerBody = type({
	username: 'string',
	password: 'string',
	client: "'ios' | 'tvos'",
	'invitation?': 'string <= 64',
	'displayName?': 'string <= 200',
	'email?': 'string <= 320',
	'deviceName?': 'string <= 64',
	'appVersion?': 'string <= 32',
}).onUndeclaredKey('delete')

/**
 * `POST /api/auth/register`: creates an account and signs the app in with it. It shares the sign-up
 * form's limits, invitation gate and policy, and answers with the same body as `POST /api/auth/sessions`.
 */
export const POST: APIRoute = route.public(async ({ request, clientAddress }) => {
	const body = await parseJson(request, registerBody, { maxBytes: 4096 })

	const result = await registerAccount(
		{
			username: body.username,
			password: body.password,
			invitation: body.invitation ?? '',
			displayName: body.displayName ?? '',
			email: body.email ?? '',
		},
		{ request, clientAddress },
	)

	switch (result.status) {
		case 'limited': {
			return noStore(tooManyRequests(result.retryAfter))
		}

		case 'busy': {
			return noStore(
				Response.json(
					{ error: { code: 'SERVER_BUSY', message: signupErrorMessage('SERVER_BUSY') } },
					{ status: 503, headers: { 'Retry-After': String(result.retryAfter) } },
				),
			)
		}

		case 'closed': {
			throw new HttpError(403, 'REGISTRATION_CLOSED', signupErrorMessage('REGISTRATION_CLOSED'))
		}

		case 'invalid': {
			if (result.error === 'USERNAME_IS_ALREADY_TAKEN') {
				throw new HttpError(409, 'USERNAME_TAKEN', signupErrorMessage(result.error))
			}

			throw new HttpError(422, 'INVALID_REGISTRATION', signupErrorMessage(result.error))
		}

		case 'created': {
			const session = await openAppSession(result.user.id, request.headers.get('user-agent'), {
				client: body.client,
				deviceName: body.deviceName,
				appVersion: body.appVersion,
			})

			return appSessionResponse(session, toUser(result.user), 201)
		}

		default: {
			throw new Error('Unhandled registration status')
		}
	}
})
