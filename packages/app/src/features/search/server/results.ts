import { withDeArrowTitles } from '#/server/dearrow-titles'
import { withWatchProgress } from '#/server/library'
import { checkLimits, LIMITS, subjectGroup, subjectKey, tooManyRequests } from '#/server/limits'
import { isSubscribed, type User } from '#/server/user'
import { retrySearchOnNewAddress } from '#/server/youtube-proxy-retry'

import type { SearchType } from '../types'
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
	{ text, cursor, type }: { text: string; cursor?: string; type: SearchType | null },
): Promise<SearchResults> {
	const page = await retrySearchOnNewAddress(async () => searchPage(text, cursor, type))
	const videos = await withDeArrowTitles(user, await withWatchProgress(user, page.videos))

	const states = await Promise.all(
		user === null
			? []
			: page.channels.map(async ({ id }) => ((await isSubscribed(user, id)) ? [id] : [])),
	)

	return { ...page, videos, subscribed: new Set(states.flat()) }
}

/** The `?…` of a result type, and of the page `cursor` names. */
export function resultsSearch(text: string, type: SearchType | null, cursor?: string): string {
	const params = new URLSearchParams({ q: text })

	if (type !== null) {
		params.set('type', type)
	}

	if (cursor !== undefined) {
		params.set('cursor', cursor)
	}

	return `?${params}`
}
