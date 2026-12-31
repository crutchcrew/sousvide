import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { YT, type Innertube } from 'youtubei.js'

import * as youtubeModule from '#/server/youtube'
import * as rotation from '#/server/youtube-proxy-rotation'
import { youtubeSearchResponseFactory } from '#tests/factories/youtube'
import { sorryError } from '#tests/helpers/proxy-rotation'

import { NO_FILTERS, parseSearchFilters } from '../types'
import { loadSearchResults, resultsSearch } from './results'

describe('search results', () => {
	afterEach(() => {
		mock.restore()
	})

	it('searches again on a new address when Google refused this one', async () => {
		const response = youtubeSearchResponseFactory.build()

		const search = mock().mockRejectedValueOnce(sorryError())
		// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-search-only client stub cannot implement the unused private client surface.
		const client = { search, actions: {} } as unknown as Innertube
		search.mockResolvedValue(new YT.Search(client.actions, response, true))
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

		const results = await loadSearchResults(null, { text: 'blender', filters: NO_FILTERS })

		expect(results.videos.map((video) => video.id)).toEqual(['search00004'])
		expect(request).toHaveBeenCalledTimes(1)
	})

	it('writes the filters into the links that read them back', () => {
		const filters = {
			type: 'videos',
			date: 'week',
			duration: 'long',
			features: ['4k', 'subtitles'],
			sort: 'popularity',
		} as const

		const search = resultsSearch('a & b', filters, 'next')

		expect(search).toBe(
			'?q=a+%26+b&type=videos&date=week&duration=long&sort=popularity&features=4k&features=subtitles&cursor=next',
		)
		expect(parseSearchFilters(new URLSearchParams(search))).toEqual(filters)
	})
})
