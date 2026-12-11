import type { APIRoute } from 'astro'

import { apiTokens } from '#/server/auth/invidious/api-tokens'
import { route } from '#/server/http'

/** Factory for `GET /api/account/tokens` with an injectable token service for tests. */
export function createGetHandler(service: Pick<typeof apiTokens, 'list'> = apiTokens): APIRoute {
	return route.authorized(
		'user',
		// The hash and the credential never leave the server: `list` does not select them.
		({ user }) => Response.json({ tokens: service.list(user.id) }),
		{ noStore: true },
	)
}

/** `GET /api/account/tokens`: the active Invidious API tokens the connected apps settings list. */
export const GET: APIRoute = createGetHandler()
