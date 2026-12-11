import { apiChannelId, type ChannelApiContext } from '#/features/channel/server/api'
import { getRelatedChannels } from '#/features/search/server/related-channels'
import { siteOrigin } from '#/server/csrf'
import type { relatedChannelsContract } from '#/server/invidious/contracts/related-channels'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import { searchChannel } from '#/server/invidious/items'

/* Upstream's `channels` action: the channels a channel features, as `relatedChannels`. */
export const GET = invidiousRoute({ access: 'instance' }, async (ctx: ChannelApiContext) => {
	const id = await apiChannelId(ctx.params.ucid ?? '')
	const continuation = ctx.url.searchParams.get('continuation') ?? undefined
	const page = await getRelatedChannels(id, continuation === '' ? undefined : continuation)
	const origin = siteOrigin(ctx.request)

	const body: typeof relatedChannelsContract.infer = {
		relatedChannels: page.channels.map((channel) => searchChannel(channel, origin)),
	}

	if (page.continuation !== null) {
		body.continuation = page.continuation
	}

	return Response.json(body, INVIDIOUS_JSON)
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
