import { invariant } from '@crutchcrew/invariant'
import type { APIRoute } from 'astro'

import { fetchFeedFull } from '#/features/feed/server/feed'
import { recordImpressions } from '#/features/feed/server/metrics'
import { noStore } from '#/server/auth/app-session-response'
import { siteOrigin } from '#/server/csrf'
import type { db as defaultDb } from '#/server/db'
import { withDeArrowTitles } from '#/server/dearrow-titles'
import { route } from '#/server/http'
import { nativeVideoCard } from '#/server/video-card.native'

type FeedItem = Awaited<ReturnType<typeof fetchFeedFull>>[number]

/* A new object: the items may come from a shared pool that must keep unsigned images. */
function nativeItem(item: FeedItem, options: Parameters<typeof nativeVideoCard>[1]): FeedItem {
	return { ...item, video: nativeVideoCard(item.video, options) }
}

/** Factory for `GET /api/feed` with an injectable database and related-videos fetch for tests. */
export function createGetHandler(
	db?: typeof defaultDb,
	fetchRelated?: Parameters<typeof fetchFeedFull>[2],
): APIRoute {
	// Public on purpose: the home partial shows an anonymous visitor an empty feed, so this does too.
	return route.public(async ({ request, locals }) => {
		const { user } = locals
		const items = user ? await fetchFeedFull(user, db, fetchRelated) : []

		/*
		 * The same fire-and-forget the home partial does: click-through learning counts what each
		 * client was shown, so an app render must count as one.
		 */
		if (user && items.length > 0) {
			recordImpressions(user, items, db).catch((error) => {
				invariant.error('[feed] recordImpressions failed:', error)
			})
		}

		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

		const videos = await withDeArrowTitles(
			user,
			items.map(({ video }) => video),
		)

		return noStore(
			Response.json({
				items: items.map((item, index) =>
					nativeItem({ ...item, video: videos[index] ?? item.video }, options),
				),
			}),
		)
	})
}

/** `GET /api/feed`: the signed-in home feed, `{ items }` as `/partials/home-feed` renders it. */
export const GET: APIRoute = createGetHandler()
