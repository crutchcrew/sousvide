import { apiChannelId, type ChannelApiContext } from '#/features/channel/server/api'
import { searchChannelItems } from '#/features/search/server/channel-search'
import { invidiousSearch } from '#/features/search/server/search.invidious'
import { siteOrigin } from '#/server/csrf'
import { queryInt } from '#/server/http'
import { invidiousJson, invidiousRoute } from '#/server/invidious/http'

export const GET = invidiousRoute({ access: 'instance' }, async (ctx: ChannelApiContext) => {
	const query = ctx.url.searchParams.get('q')

	if (query === null) {
		return invidiousJson({ error: 'Missing search query' }, 400)
	}

	const page = queryInt(ctx.url, 'page', { min: 1, max: 10_000, default: 1 })
	const channelId = await apiChannelId(ctx.params.ucid ?? '')
	const items = query === '' ? [] : await searchChannelItems({ query, channelId, page })

	return invidiousJson(invidiousSearch(items, siteOrigin(ctx.request)))
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
