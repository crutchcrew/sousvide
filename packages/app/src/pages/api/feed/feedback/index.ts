import type { APIRoute } from 'astro'

import { siteOrigin } from '#/server/csrf'
import { listBlockedChannels, listNotInterestedVideos } from '#/server/hidden'
import { route } from '#/server/http'
import { signedAvatarUrl } from '#/server/video.native'

/**
 * `GET /api/feed/feedback`: the channels marked "Don't recommend" and the videos marked "Not
 * interested", `{ channels, videos }`, newest first, so the app can list and undo them. Avatars
 * are signed like `GET /api/hidden`. One entry is marked or unmarked with `PUT` or `DELETE` on
 * `/api/feed/feedback/{videos,channels}/:id`.
 */
export const GET: APIRoute = route.authorized(
	'user',
	({ request, user }) => {
		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

		return Response.json({
			channels: listBlockedChannels(user.id).map((channel) =>
				Object.assign(channel, { avatarUrl: signedAvatarUrl(channel.avatarUrl, options) }),
			),
			videos: listNotInterestedVideos(user.id),
		})
	},
	{ noStore: true },
)
