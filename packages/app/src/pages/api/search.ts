import type { APIRoute } from 'astro'

import { cursorPage, nextPageCursor, searchCursor } from '#/features/search/server/cursor'
import { loadSearchPage } from '#/features/search/server/load'
import { parseSearchQuery } from '#/features/search/server/query'
import { siteOrigin } from '#/server/csrf'
import { queryString, route } from '#/server/http'
import { badRequest } from '#/server/native-api'
import { nativeSearchItem, withItemProgress } from '#/server/search-item.native'

/**
 * `GET /api/search?q=&cursor=` plus the filters (`type`, `date`, `duration`, `sort`, `features`,
 * or YouTube's `sp`): one page of results, `{ items, nextCursor }`. `nextCursor` is null on the
 * last page. It spends the bucket the search page spends, so the two share one budget.
 */
export const GET: APIRoute = route.public(
	async ({ request, locals }) => {
		const url = new URL(request.url)

		if (queryString(url, 'q') === null) {
			throw badRequest('Missing search query')
		}

		const page = cursorPage(searchCursor, queryString(url, 'cursor'))
		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }
		const found = await loadSearchPage({ ...parseSearchQuery(url.searchParams), page })

		return Response.json({
			items: await withItemProgress(
				locals.user,
				found.items.map((entry) => nativeSearchItem(entry, options)),
			),
			nextCursor: nextPageCursor(searchCursor, page, found.hasMore),
		})
	},
	{ limit: { bucket: 'search', subject: 'user' } },
)
