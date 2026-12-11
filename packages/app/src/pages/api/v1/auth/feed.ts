import { listSubscriptionVideos } from '#/features/feed/server/feed'
import { channelVideo, feedPagination } from '#/features/feed/server/feed.invidious'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { siteOrigin } from '#/server/csrf'
import { INVIDIOUS_JSON } from '#/server/invidious/http'

export const GET = invidiousAuthRoute(async ({ user, request, url }) => {
	const page = await listSubscriptionVideos(user, {
		...feedPagination(url),
		since: new Date(Date.now() - 30 * 86_400_000),
		hidden: 'exclude',
	})

	return Response.json(
		{
			notifications: [],
			videos: page.videos.map((video) => channelVideo(video, siteOrigin(request))),
		},
		INVIDIOUS_JSON,
	)
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
