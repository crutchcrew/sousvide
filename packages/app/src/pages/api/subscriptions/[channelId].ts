import type { APIRoute } from 'astro'

import { subscribeToChannel, unsubscribeFromChannel } from '#/features/account/server'
import { refreshChannelNow } from '#/features/channel/jobs/refresh-channels'
import { siteOrigin } from '#/server/csrf'
import { channelIdParam, noContent, route } from '#/server/http'
import { nativeSubscription } from '#/server/subscription.native'

/**
 * `PUT /api/subscriptions/:channelId`: subscribes the viewer to the channel and answers the
 * subscription as `GET /api/subscriptions` lists it. Idempotent: a repeat answers the same row.
 */
export const PUT: APIRoute = route.authorized(
	'user',
	async ({ params, request, user }) => {
		const channelId = channelIdParam(params.channelId)
		const subscription = await subscribeToChannel(user, channelId)
		// The response doesn't wait for YouTube, and `refreshChannelNow` never rejects.
		// oxlint-disable-next-line eslint/no-void -- Fire and forget by design.
		void refreshChannelNow(channelId)

		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

		return Response.json(nativeSubscription(subscription, options))
	},
	{ noStore: true },
)

/** `DELETE /api/subscriptions/:channelId`: unsubscribes the viewer from the channel. Idempotent, 204. */
export const DELETE: APIRoute = route.authorized(
	'user',
	async ({ params, user }) => {
		await unsubscribeFromChannel(user, channelIdParam(params.channelId))

		return noContent()
	},
	{ noStore: true },
)
