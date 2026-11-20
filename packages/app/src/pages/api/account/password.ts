import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { changeAccountPassword } from '#/features/account/commands'
import { noContent, parseJson, route } from '#/server/http'
import { tooManyRequests } from '#/server/limits'

const passwordBody = type({
	currentPassword: 'string >= 1',
	newPassword: 'string',
}).onUndeclaredKey('delete')

/**
 * `PUT /api/account/password` with `{ currentPassword, newPassword }`: 204. Every other session is
 * signed out; the caller's own stays.
 */
export const PUT: APIRoute = route.authorized(
	'user',
	async ({ request, clientAddress, locals, user }) => {
		const passwords = await parseJson(request, passwordBody, { maxBytes: 4096 })

		const limited = await changeAccountPassword(user, passwords, {
			request,
			clientAddress,
			keepSessionId: locals.sessionId,
		})

		return limited === null ? noContent() : tooManyRequests(limited.retryAfter)
	},
	{ noStore: true },
)
