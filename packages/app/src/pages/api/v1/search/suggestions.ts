import { searchSuggestions } from '#/features/search/server/discovery'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

/* The bucket of `GET /api/search/suggestions`: the search rule, in a key of its own. */
export const GET = invidiousRoute(
	{ access: 'instance', limit: { bucket: 'search', subject: 'user', key: 'search-suggestions' } },
	async (ctx: { url: URL; locals: { user: User | null } }) => {
		const query = ctx.url.searchParams.get('q') ?? ''

		return Response.json({ query, suggestions: await searchSuggestions(query) }, INVIDIOUS_JSON)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
