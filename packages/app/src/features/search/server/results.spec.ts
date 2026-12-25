import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser, YT, type Innertube } from 'youtubei.js'

import * as youtubeModule from '#/server/youtube'
import * as rotation from '#/server/youtube-proxy-rotation'
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'
import { sorryError } from '#tests/helpers/proxy-rotation'

import { loadSearchResults } from './results'

describe('search results', () => {
	afterEach(() => {
		mock.restore()
	})

	it('searches again on a new address when Google refused this one', async () => {
		const response = Parser.parseResponse({
			contents: {
				twoColumnSearchResultsRenderer: {
					primaryContents: {
						sectionListRenderer: {
							contents: [
								{
									itemSectionRenderer: {
										contents: [youtubeSearchVideoFactory.transient({ id: 'search00004' }).build()],
									},
								},
							],
						},
					},
				},
			},
		})

		const search = mock().mockRejectedValueOnce(sorryError())
		// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-search-only client stub cannot implement the unused private client surface.
		const client = { search, actions: {} } as unknown as Innertube
		search.mockResolvedValue(new YT.Search(client.actions, response, true))
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

		const results = await loadSearchResults(null, { text: 'blender', type: null })

		expect(results.videos.map((video) => video.id)).toEqual(['search00004'])
		expect(request).toHaveBeenCalledTimes(1)
	})
})
