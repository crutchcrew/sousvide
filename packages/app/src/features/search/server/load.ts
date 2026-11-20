import type { SearchItem } from '#/server/invidious/search-types'

import { searchChannelPage } from './channel-search'
import { toYtParams } from './filters'
import { searchItemsPage, type SearchItemsPage } from './ordered'
import type { parseSearchQuery } from './query'

type SearchQuery = ReturnType<typeof parseSearchQuery>

/** One page of search results and whether another follows; the native search route pages with it. */
// oxlint-disable-next-line typescript/promise-function-async -- Forward the selected document loader promise.
export function loadSearchPage(query: SearchQuery): Promise<SearchItemsPage> {
	if (query.query === '') {
		return Promise.resolve({ items: [], hasMore: false })
	}

	if (query.channelId !== undefined) {
		return searchChannelPage({
			query: query.query,
			channelId: query.channelId,
			page: query.page,
		})
	}

	return searchItemsPage({ query: query.query, sp: toYtParams(query.filters, query.page) })
}

/** The items alone, for the Invidious search route, which pages by number. */
export async function loadSearchItems(query: SearchQuery): Promise<SearchItem[]> {
	const page = await loadSearchPage(query)

	return page.items
}
