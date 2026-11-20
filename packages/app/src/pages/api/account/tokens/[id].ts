import type { APIRoute } from 'astro'

import { apiTokens } from '#/server/auth/invidious/api-tokens'
import { HttpError, noContent, route } from '#/server/http'
import type { User } from '#/server/user'

interface DeleteContext {
	request: Request
	params: Record<string, string | undefined>
	locals: { user: User | null }
}

/** `DELETE /api/account/tokens/<id>`: revokes one connected app, or every one with `all`. 204. */
export function createTokenDeletion(
	service: Pick<typeof apiTokens, 'revoke' | 'revokeAll'> = apiTokens,
): (ctx: DeleteContext) => Promise<Response> {
	return route.authorized(
		'user',
		({ params, user }) => {
			if (params.id === 'all') {
				service.revokeAll(user.id)
			} else if (!service.revoke(user.id, params.id ?? '')) {
				throw new HttpError(404, 'NOT_FOUND', 'Token not found')
			}

			return noContent()
		},
		{ noStore: true },
	)
}

export const DELETE: APIRoute = createTokenDeletion()
