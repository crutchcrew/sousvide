import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { INVIDIOUS_JSON } from '#/server/invidious/http'
import { getSubscriptionList } from '#/server/user'

export const GET = invidiousAuthRoute(async ({ user }) => {
	const channels = await getSubscriptionList(user)

	return Response.json(
		channels.map(({ displayName, channelId }) => ({ author: displayName, authorId: channelId })),
		INVIDIOUS_JSON,
	)
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
