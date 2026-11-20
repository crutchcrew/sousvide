import type { APIRoute } from 'astro'

import { unhideAllVideos } from '#/server/hidden'
import { noContent, route } from '#/server/http'

/** `DELETE /api/hidden/videos`: unhides every hidden video ("Unhide all"). 204. */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ user }) => {
		unhideAllVideos(user.id)

		return noContent()
	},
	{ noStore: true },
)
