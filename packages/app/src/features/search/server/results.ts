import { withDeArrowTitles } from '#/server/dearrow-titles'
import { withWatchProgress } from '#/server/library'
import { checkLimits, LIMITS, subjectGroup, subjectKey, tooManyRequests } from '#/server/limits'
import { isSubscribed, type User } from '#/server/user'
import { retrySearchOnNewAddress } from '#/server/youtube-proxy-retry'

import type { SearchFilters } from '../types'
import { searchPage, type SearchPage } from './search'

/** One page of `/search`, as the page and its partial render it. */
export interface SearchResults extends SearchPage {
	/** The ids of the listed channels the viewer is subscribed to. */
	subscribed: Set<string>
}

/** Counts one search by this visitor: the 429 for one who is over the limit, else null. */
export function searchLimitDenial(
	user: User | null,
	request: Request,
	clientAddress: string,
): Response | null {
	const limited = checkLimits([
		`${subjectKey(user, request, clientAddress)}:search`,
		LIMITS.search,
		subjectGroup(user, request, clientAddress),
	])

	return limited === null ? null : tooManyRequests(limited)
}

/** A page of results with the viewer's own watch progress, titles and subscriptions. Throws when YouTube fails. */
export async function loadSearchResults(
	user: User | null,
	{ text, cursor, filters }: { text: string; cursor?: string; filters: SearchFilters },
): Promise<SearchResults> {
	const page = await retrySearchOnNewAddress(async () => searchPage(text, cursor, filters))
	const videos = await withDeArrowTitles(user, await withWatchProgress(user, page.videos))

	const states = await Promise.all(
		user === null
			? []
			: page.channels.map(async ({ id }) => ((await isSubscribed(user, id)) ? [id] : [])),
	)

	return { ...page, videos, subscribed: new Set(states.flat()) }
}

/** The `?…` of a search with its filters, and of the page `cursor` names. */
export function resultsSearch(text: string, filters: SearchFilters, cursor?: string): string {
	const params = new URLSearchParams({ q: text })

	for (const name of ['type', 'date', 'duration', 'sort'] as const) {
		const value = filters[name]

		if (value !== null) {
			params.set(name, value)
		}
	}

	for (const feature of filters.features) {
		params.append('features', feature)
	}

	if (cursor !== undefined) {
		params.set('cursor', cursor)
	}

	return `?${params}`
}
