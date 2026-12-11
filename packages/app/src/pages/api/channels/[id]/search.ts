import type { APIRoute } from 'astro'

import { searchChannelPage } from '#/features/search/server/channel-search'
import { channelSearchCursor, cursorPage, nextPageCursor } from '#/features/search/server/cursor'
import { siteOrigin } from '#/server/csrf'
import { channelIdParam, queryString, route } from '#/server/http'
import { badRequest } from '#/server/native-api'
import { nativeSearchItem, withItemProgress } from '#/server/search-item.native'

const MAX_QUERY_LENGTH = 200

/**
 * `GET /api/channels/:id/search?q=&cursor=`: one page of a channel's own search,
 * `{ items, nextCursor }`. `nextCursor` is null on the last page.
 */
export const GET: APIRoute = route.public(async ({ params, request, locals }) => {
	const channelId = channelIdParam(params.id)
	const url = new URL(request.url)
	const query = queryString(url, 'q') ?? ''

	if (query === '' || query.length > MAX_QUERY_LENGTH) {
		throw badRequest(query === '' ? 'Missing search query' : 'Search query is too long')
	}

	const page = cursorPage(channelSearchCursor(channelId), queryString(url, 'cursor'))
	const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }
	const found = await searchChannelPage({ query, channelId, page })

	return Response.json({
		items: await withItemProgress(
			locals.user,
			found.items.map((entry) => nativeSearchItem(entry, options)),
		),
		nextCursor: nextPageCursor(channelSearchCursor(channelId), page, found.hasMore),
	})
})
