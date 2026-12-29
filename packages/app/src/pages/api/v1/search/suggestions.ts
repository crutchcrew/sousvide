import { searchSuggestions } from '#/features/search/server/discovery'
import { INVIDIOUS_JSON, invidiousRoute, type InvidiousRouteContext } from '#/server/invidious/http'

/* The bucket of `GET /api/search/suggestions`: the search rule, in a key of its own. */
export const GET = invidiousRoute(
	{ access: 'instance', limit: { bucket: 'search', subject: 'user', key: 'search-suggestions' } },
	async (ctx: Pick<InvidiousRouteContext, 'url' | 'locals'>) => {
		const query = ctx.url.searchParams.get('q') ?? ''

		return Response.json({ query, suggestions: await searchSuggestions(query) }, INVIDIOUS_JSON)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
