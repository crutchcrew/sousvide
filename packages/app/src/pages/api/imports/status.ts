import type { APIRoute } from 'astro'

import { noContent, route } from '#/server/http'
import { cancelWarming, warmingProgress } from '#/server/import-warming'

/** `GET /api/imports/status`, polled by `ImportInProgress`: the running import's progress, or `null` once feeds are ready. */
export const GET: APIRoute = route.authorized(
	'user',
	({ user }) => Response.json({ progress: warmingProgress(user.id) }),
	{ noStore: true },
)

/**
 * `DELETE /api/imports/status` cancels the import: it stops fetching channels and feeds for the
 * running import. What the import already saved stays; the feeds fill in on first visit instead.
 */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ user }) => {
		cancelWarming(user.id)

		return noContent()
	},
	{ noStore: true },
)
