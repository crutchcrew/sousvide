import { invidiousSearch } from '#/features/search/server/search.invidious'
import { getRegionalTrending, trendingRegion } from '#/features/search/server/trending-region'
import { hidesAiChannels } from '#/server/aislist'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: { request: Request; url: URL; locals: { user: User | null } }) => {
		/* Like upstream, unknown types fall through to the default page. */
		const raw = queryString(ctx.url, 'type')?.toLowerCase()
		const type = raw === 'gaming' || raw === 'livestreams' ? raw : 'default'

		const region = trendingRegion(queryString(ctx.url, 'region'))

		const items = await getRegionalTrending({ type, region }, undefined, {
			hideAiChannels: hidesAiChannels(ctx.locals.user),
		})

		return Response.json(invidiousSearch(items, siteOrigin(ctx.request)), INVIDIOUS_JSON)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
