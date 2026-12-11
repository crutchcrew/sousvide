import { loadSearchItems } from '#/features/search/server/load'
import { parseSearchQuery } from '#/features/search/server/query'
import { invidiousSearch } from '#/features/search/server/search.invidious'
import { siteOrigin } from '#/server/csrf'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

/* The bucket of the search page and of `GET /api/search`, so the three share one allowance. */
export const GET = invidiousRoute(
	{ access: 'instance', limit: { bucket: 'search', subject: 'user' } },
	async (ctx: { request: Request; url: URL; locals: { user: User | null } }) => {
		if (!ctx.url.searchParams.has('q')) {
			return Response.json({ error: 'Missing search query' }, { ...INVIDIOUS_JSON, status: 400 })
		}

		const query = parseSearchQuery(ctx.url.searchParams)

		const items = await loadSearchItems(query)

		return Response.json(invidiousSearch(items, siteOrigin(ctx.request)), INVIDIOUS_JSON)
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
