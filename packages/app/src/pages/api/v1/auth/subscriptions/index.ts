import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { invidiousJson } from '#/server/invidious/http'
import { getSubscriptionList } from '#/server/user'

export const GET = invidiousAuthRoute(async ({ user }) => {
	const channels = await getSubscriptionList(user)

	return invidiousJson(
		channels.map(({ displayName, channelId }) => ({ author: displayName, authorId: channelId })),
	)
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
