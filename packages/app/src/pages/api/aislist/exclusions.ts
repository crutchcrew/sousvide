import type { APIRoute } from 'astro'

import { removeRedundantExclusions } from '#/server/aislist-exclusions'
import { noContent, route } from '#/server/http'

/**
 * `DELETE /api/aislist/exclusions`: removes the viewer's "Don't recommend channel" marks on channels
 * the AiSList keeps out of their recommendations anyway. 204.
 */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ user }) => {
		removeRedundantExclusions(user)

		return noContent()
	},
	{ noStore: true },
)
