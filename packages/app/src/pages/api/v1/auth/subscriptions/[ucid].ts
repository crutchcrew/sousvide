import { subscribeToChannel, unsubscribeFromChannel } from '#/features/account/server'
import { refreshChannelNow } from '#/features/channel/jobs/refresh-channels'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { HttpError } from '#/server/http'
import { isChannelId } from '#/server/youtube'

function channelId(value: string | undefined): string {
	if (!isChannelId(value)) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid channel id')
	}

	return value
}

export const POST = invidiousAuthRoute(async ({ params, user }) => {
	const ucid = channelId(params.ucid)
	await subscribeToChannel(user, ucid)
	// oxlint-disable-next-line eslint/no-void -- Refresh asynchronously, as in the native subscription route.
	void refreshChannelNow(ucid)

	return new Response(null, { status: 204 })
})

export const DELETE = invidiousAuthRoute(async ({ params, user }) => {
	await unsubscribeFromChannel(user, channelId(params.ucid))

	return new Response(null, { status: 204 })
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
