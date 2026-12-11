import type { APIRoute } from 'astro'

import { siteOrigin } from '#/server/csrf'
import { listHiddenChannels, listHiddenVideos } from '#/server/hidden'
import { route } from '#/server/http'
import { signedAvatarUrl } from '#/server/video.native'

/**
 * `GET /api/hidden`: the viewer's hidden channels and videos, `{ channels, videos }`, newest first.
 * One entry is hidden or unhidden with `PUT` or `DELETE` on `/api/hidden/{videos,channels}/:id`.
 */
export const GET: APIRoute = route.authorized(
	'user',
	({ request, user }) => {
		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

		return Response.json({
			channels: listHiddenChannels(user.id).map((channel) =>
				Object.assign(channel, { avatarUrl: signedAvatarUrl(channel.avatarUrl, options) }),
			),
			videos: listHiddenVideos(user.id),
		})
	},
	{ noStore: true },
)
