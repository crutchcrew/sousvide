import { type } from 'arktype'

import { cached, recordYoutubeRequest } from '#/server/cache'
import type { resolveUrlContract } from '#/server/invidious/contracts/resolveurl'
import { guard } from '#/server/upstream'
import { withTimeout, youtube, YOUTUBE_SEARCH_TIMEOUT_MS } from '#/server/youtube'

const resolvedPayload = type({
	'browseId?': 'string',
	'videoId?': 'string',
	'playlistId?': 'string',
	'startTimeSeconds?': 'number',
	'params?': 'string',
})

// oxlint-disable-next-line typescript/promise-function-async -- Forward the cache promise without an unnecessary async wrapper.
export function searchSuggestions(query: string): Promise<string[]> {
	return cached(`invidious-suggestions:${query}`, 60_000, async () => {
		const client = await youtube()

		// oxlint-disable-next-line typescript/promise-function-async -- The circuit owns this promise.
		return guard('innertube-browse', () => {
			recordYoutubeRequest()

			return withTimeout(client.getSearchSuggestions(query), YOUTUBE_SEARCH_TIMEOUT_MS)
		})
	})
}

export type SearchUrlResolution =
	| { kind: 'resolved'; result: typeof resolveUrlContract.infer }
	| { kind: 'unknown' }
	| { kind: 'failed'; error: unknown }

export async function resolveSearchUrl(url: string): Promise<SearchUrlResolution> {
	try {
		const client = await youtube()

		// oxlint-disable-next-line typescript/promise-function-async -- The circuit owns this promise.
		const endpoint = await guard('innertube-browse', () => {
			recordYoutubeRequest()

			return withTimeout(client.resolveURL(url), YOUTUBE_SEARCH_TIMEOUT_MS)
		})

		const payload = resolvedPayload(endpoint.payload)
		const pageType = endpoint.metadata.page_type ?? ''

		if (payload instanceof type.errors || pageType === 'WEB_PAGE_TYPE_UNKNOWN' || pageType === '') {
			return { kind: 'unknown' }
		}

		const result: typeof resolveUrlContract.infer = { params: payload.params ?? null, pageType }

		if (payload.browseId !== undefined) {
			result.browseId = payload.browseId
		}

		if (payload.browseId?.startsWith('UC') === true) {
			result.ucid = payload.browseId
		}

		if (payload.videoId !== undefined) {
			result.videoId = payload.videoId
		}

		if (payload.playlistId !== undefined) {
			result.playlistId = payload.playlistId
		}

		if (payload.startTimeSeconds !== undefined) {
			result.startTimeSeconds = payload.startTimeSeconds
		}

		return { kind: 'resolved', result }
	} catch (error) {
		return { kind: 'failed', error }
	}
}
