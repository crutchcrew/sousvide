import type { APIRoute } from 'astro'

import { countLiveChannels } from '#/features/feed/server/feed'
import { noStore } from '#/server/auth/app-session-response'
import type { getChannelStreams } from '#/server/channel'
import type { LibraryDb } from '#/server/db/types'
import { route } from '#/server/http'

/**
 * Factory for `GET /api/feed/live-count` with an injectable database and live-stream fetch for
 * tests.
 */
export function createGetHandler(
	db?: LibraryDb,
	fetchStreams?: typeof getChannelStreams,
): APIRoute {
	return route.authorized('user', async ({ user }) => {
		const count = await countLiveChannels(user, db, fetchStreams)

		return noStore(Response.json({ count }))
	})
}

/**
 * `GET /api/feed/live-count`: `{ count }`, how many subscribed channels are live now. The sidebar's
 * Live badge refreshes it while the sidebar is open, since the header persists across client-side
 * navigations. The count is memoized per user for a minute.
 */
export const GET: APIRoute = createGetHandler()
