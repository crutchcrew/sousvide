import type { APIRoute } from 'astro'

import { siteOrigin } from '#/server/csrf'
import type { LibraryDb } from '#/server/db/types'
import { route } from '#/server/http'
import { nativeSubscription } from '#/server/subscription.native'
import { getSubscriptionList } from '#/server/user'

/** Factory for `GET /api/subscriptions` with an injectable database for tests. */
export function createGetHandler(db?: LibraryDb): APIRoute {
	return route.authorized(
		'user',
		async ({ request, user }) => {
			const subscriptions = await getSubscriptionList(user, db)
			const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

			return Response.json({
				channels: subscriptions.map((subscription) => nativeSubscription(subscription, options)),
			})
		},
		{ noStore: true },
	)
}

/** `GET /api/subscriptions`: the channels the user subscribes to, ordered by name. */
export const GET: APIRoute = createGetHandler()
