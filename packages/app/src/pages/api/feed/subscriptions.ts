import type { APIRoute } from 'astro'

import {
	decodeSubscriptionCursor,
	encodeSubscriptionCursor,
	isCaughtUp,
	listSubscriptionVideos,
	subscriptionTabQuery,
} from '#/features/feed/server/feed'
import { parseSubscriptionsTab } from '#/features/feed/tabs'
import { siteOrigin } from '#/server/csrf'
import type { LibraryDb } from '#/server/db/types'
import { hiddenIds } from '#/server/hidden'
import { HttpError, queryString, route } from '#/server/http'
import { warmingProgress } from '#/server/import-warming'
import { getSubscriptions } from '#/server/user'
import { nativeVideoCard } from '#/server/video-card.native'

/** Factory for `GET /api/feed/subscriptions` with an injectable database for tests. */
export function createGetHandler(db?: LibraryDb): APIRoute {
	return route.authorized(
		'user',
		async ({ request, user }) => {
			const url = new URL(request.url)
			const tab = parseSubscriptionsTab(queryString(url, 'tab') ?? 'latest')

			if (tab === null) {
				throw new HttpError(400, 'INVALID_TAB', 'Tab must be latest or hidden')
			}

			const cursorParam = queryString(url, 'cursor')
			const cursor = cursorParam === null ? undefined : decodeSubscriptionCursor(tab, cursorParam)

			const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }
			const subscriptions = await getSubscriptions(user, db)
			const hasHiddenChannels = hiddenIds(user.id, db).channels.size > 0
			const importing = warmingProgress(user.id)

			// While an import warms the feed the page shows its progress and skips the feed work.
			if (importing) {
				return Response.json({
					tab,
					items: [],
					nextCursor: null,
					caughtUp: false,
					subscriptionCount: subscriptions.length,
					hasHiddenChannels,
					importing,
				})
			}

			// The page's own tab queries and Hide watched setting, so the app lists what the page does.
			const page = await listSubscriptionVideos(
				user,
				{ ...subscriptionTabQuery(tab), cursor, hideWatched: user.preferences.hideWatched },
				db,
			)

			// "All caught up" belongs to the first page.
			const caughtUp =
				cursor === undefined &&
				(await isCaughtUp(user, { query: subscriptionTabQuery(tab), page }, db))

			return Response.json({
				tab,
				items: page.videos.map((video) => nativeVideoCard(video, options)),
				nextCursor: encodeSubscriptionCursor(tab, page.nextCursor),
				caughtUp,
				subscriptionCount: subscriptions.length,
				hasHiddenChannels,
				importing: null,
			})
		},
		{ noStore: true },
	)
}

/**
 * `GET /api/feed/subscriptions?tab=&cursor=`: one page of a subscriptions tab, newest first, with
 * `nextCursor` (null on the last page; a tab's cursor is `INVALID_CURSOR` on the other) and the
 * page's summary: "All caught up", the channel count, whether any channel is hidden and the
 * import progress while one warms the feed. Live streams and VODs are `GET /api/feed/live`.
 */
export const GET: APIRoute = createGetHandler()
