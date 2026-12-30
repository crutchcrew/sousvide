import type { APIRoute } from 'astro'

import {
	decodeSubscriptionCursor,
	encodeSubscriptionCursor,
	isCaughtUp,
	listLiveSubscriptionVideos,
	listSubscriptionVideos,
	pastStreamsQuery,
} from '#/features/feed/server/feed'
import type { getChannelStreams } from '#/server/channel'
import { siteOrigin } from '#/server/csrf'
import type { LibraryDb } from '#/server/db/types'
import { withDeArrowTitles } from '#/server/dearrow-titles'
import { queryString, route } from '#/server/http'
import { warmingProgress } from '#/server/import-warming'
import { getSubscriptions } from '#/server/user'
import { nativeVideoCard } from '#/server/video-card.native'

/**
 * Factory for `GET /api/feed/live` with an injectable database and live-stream fetch for tests.
 */
export function createGetHandler(
	db?: LibraryDb,
	fetchStreams?: typeof getChannelStreams,
): APIRoute {
	return route.authorized(
		'user',
		async ({ request, user }) => {
			const cursorParam = queryString(new URL(request.url), 'cursor')

			const cursor =
				cursorParam === null ? undefined : decodeSubscriptionCursor('live', cursorParam)

			const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }
			const subscriptions = await getSubscriptions(user, db)
			const importing = warmingProgress(user.id)

			// While an import warms the feed the page shows its progress and skips the feed work.
			if (importing) {
				return Response.json({
					items: [],
					nextCursor: null,
					live: [],
					caughtUp: false,
					subscriptionCount: subscriptions.length,
					importing,
				})
			}

			/* "Live now" and "All caught up" belong to the first page. Live comes first: confirming a channel stores streams that just ended as VODs, so the past streams below include them. */
			const firstPage = cursor === undefined
			const live = firstPage ? await listLiveSubscriptionVideos(user, db, fetchStreams) : []

			// The page's own past-streams query and Hide watched setting, so the app lists what the page does.
			const page = await listSubscriptionVideos(
				user,
				{ ...pastStreamsQuery(), cursor, hideWatched: user.preferences.hideWatched },
				db,
			)

			const caughtUp =
				firstPage && (await isCaughtUp(user, { query: pastStreamsQuery(), page }, db))

			// Live first: the lookups queue in this order, and a list waits only so long for its titles.
			const [liveItems, items] = await Promise.all([
				withDeArrowTitles(user, live),
				withDeArrowTitles(user, page.videos),
			])

			return Response.json({
				items: items.map((video) => nativeVideoCard(video, options)),
				nextCursor: encodeSubscriptionCursor('live', page.nextCursor),
				live: liveItems.map((video) => nativeVideoCard(video, options)),
				caughtUp,
				subscriptionCount: subscriptions.length,
				importing: null,
			})
		},
		{ noStore: true },
	)
}

/**
 * `GET /api/feed/live?cursor=`: the Live page. `items` is one page of past streams (finished
 * streams of subscribed channels, newest first) and `nextCursor` its next page, null on the last
 * one; a subscriptions cursor is `INVALID_CURSOR` here. The first page also carries `live`, the
 * streams running now, and `caughtUp`, true when Hide watched emptied the past streams.
 * `subscriptionCount` is the number of channels you subscribe to and `importing` the progress
 * while an import warms the feed.
 */
export const GET: APIRoute = createGetHandler()
