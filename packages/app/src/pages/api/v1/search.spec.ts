import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Innertube, Parser, YTNodes } from 'youtubei.js'

import { assertContract } from '#/server/invidious/contracts/assert'
import { resolveUrlContract } from '#/server/invidious/contracts/resolveurl'
import { searchContract } from '#/server/invidious/contracts/search'
import { suggestionsContract } from '#/server/invidious/contracts/suggestions'
import * as youtubeModule from '#/server/youtube'
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { GET as resolve } from './resolveurl'
import { GET as search } from './search'
import { GET as suggest } from './search/suggestions'

const client = await Innertube.create({
	generate_session_locally: true,
	retrieve_player: false,
	retrieve_innertube_config: false,
})

function context(query: string) {
	const request = new Request(`https://sousvide.test/api/v1/search${query}`)

	/* An anonymous request is limited by its address, which the route reads from the context. */
	return {
		request,
		url: new URL(request.url),
		clientAddress: '203.0.113.21',
		locals: { user: null },
	}
}

describe('search', () => {
	afterEach(() => {
		mock.restore()
	})

	it('search requires q and honors disabled/private gates', async () => {
		const results = await Promise.all([
			search(context(''), true, true),
			search(context('?q=a'), false, true),
			search(context('?q=a'), true, false),
		])

		expect(
			await Promise.all(
				results.map(async (res) => ({ status: res.status, body: await res.json() })),
			),
		).toEqual([
			{ status: 400, body: { error: 'Missing search query' } },
			{ status: 404, body: { error: 'Not found' } },
			{ status: 403, body: { error: 'Sign in required' } },
		])
	})

	it('search returns a contract-valid bare array and forwards offset and filters', async () => {
		const response = Parser.parseResponse({
			contents: {
				twoColumnSearchResultsRenderer: {
					primaryContents: {
						sectionListRenderer: {
							contents: [
								{ itemSectionRenderer: { contents: [youtubeSearchVideoFactory.build()] } },
							],
						},
					},
				},
			},
		})

		const execute = mock().mockResolvedValue(response)
		// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-search-only client stub cannot implement the unused private client surface.
		const searchClient = { actions: { execute } } as unknown as Innertube
		spyOn(youtubeModule, 'youtube').mockResolvedValue(searchClient)

		const result = await search(
			context('?q=route+test&type=video&page=2&unknown=ignored'),
			true,
			true,
		)

		const body = await result.json()
		expect(result.status).toBe(200)
		assertContract(searchContract, body)
		expect(execute.mock.calls).toEqual([
			['/search', { query: 'route test', params: 'EgIQAUgU8AEB', parse: true }],
		])
	})

	it('suggestions default to an empty query and cache results', async () => {
		const getSearchSuggestions = spyOn(client, 'getSearchSuggestions').mockResolvedValue([
			'science',
			'science news',
		])

		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
		const response = await suggest(context(''), true, true)
		const body = await response.json()
		await suggest(context(''), true, true)
		expect({ status: response.status, body, calls: getSearchSuggestions.mock.calls }).toEqual({
			status: 200,
			body: { query: '', suggestions: ['science', 'science news'] },
			calls: [['']],
		})
		assertContract(suggestionsContract, body)
	})

	it('suggestion failures return error 500', async () => {
		spyOn(client, 'getSearchSuggestions').mockRejectedValue(new Error('Unavailable'))
		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
		const response = await suggest(context('?q=failed-suggestion'), true, true)
		expect({ status: response.status, body: await response.json() }).toEqual({
			status: 500,
			body: { error: 'Internal server error' },
		})
	})

	it.each([
		[
			{ watchEndpoint: { videoId: 'search00001', playlistId: 'PLtest', startTimeSeconds: 10 } },
			'WEB_PAGE_TYPE_WATCH',
			{
				videoId: 'search00001',
				playlistId: 'PLtest',
				startTimeSeconds: 10,
				params: null,
				pageType: 'WEB_PAGE_TYPE_WATCH',
			},
		],
		[
			{ browseEndpoint: { browseId: 'UCtest' } },
			'WEB_PAGE_TYPE_CHANNEL',
			{ browseId: 'UCtest', ucid: 'UCtest', params: null, pageType: 'WEB_PAGE_TYPE_CHANNEL' },
		],
	])('resolve URL maps endpoint %#', async (endpoint, pageType, expected) => {
		spyOn(client, 'resolveURL').mockResolvedValue(
			new YTNodes.NavigationEndpoint({
				...endpoint,
				commandMetadata: { webCommandMetadata: { webPageType: pageType } },
			}),
		)

		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

		const response = await resolve(
			context('?url=https://www.youtube.com/watch?v=search00001'),
			true,
			true,
		)

		const body = await response.json()
		expect({ status: response.status, body }).toEqual({ status: 200, body: expected })
		assertContract(resolveUrlContract, body)
	})

	it('resolve missing, unknown and failing URLs', async () => {
		const resolveUrl = spyOn(client, 'resolveURL').mockResolvedValue(
			new YTNodes.NavigationEndpoint({
				commandMetadata: { webCommandMetadata: { webPageType: 'WEB_PAGE_TYPE_UNKNOWN' } },
			}),
		)

		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
		const missing = await resolve(context(''), true, true)
		const unknown = await resolve(context('?url=unknown'), true, true)
		resolveUrl.mockRejectedValue(new Error('Unresolvable'))
		const failed = await resolve(context('?url=broken'), true, true)
		expect([
			{ status: missing.status, body: await missing.json() },
			{ status: unknown.status, body: await unknown.json() },
			{ status: failed.status, body: await failed.json() },
		]).toEqual([
			{ status: 400, body: { error: 'Missing URL to resolve' } },
			{ status: 400, body: { error: 'Unknown url' } },
			{ status: 500, body: { error: 'Internal server error' } },
		])
	})

	it('legacy channel filter uses one browse request and keeps the search result shape', async () => {
		const response = Parser.parseResponse({
			onResponseReceivedActions: [
				{
					appendContinuationItemsAction: {
						continuationItems: [
							{ itemSectionRenderer: { contents: [youtubeSearchVideoFactory.build()] } },
						],
					},
				},
			],
		})

		const execute = mock().mockResolvedValue(response)
		// SAFETY: Only actions.execute is used; the parsed stub bypasses the unused private client implementation.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- The real client's private fields and overloaded execute cannot be represented structurally.
		const searchClient = { actions: { execute } } as unknown as Innertube
		spyOn(youtubeModule, 'youtube').mockResolvedValue(searchClient)
		const responseBody = await search(context('?q=channel:UCtest+science&page=2'), true, true)
		const body = await responseBody.json()
		expect(responseBody.status).toBe(200)
		assertContract(searchContract, body)
		expect(execute).toHaveBeenCalledTimes(1)
		expect(execute.mock.calls[0]?.[0]).toBe('/browse')
		expect(body).toHaveLength(1)
	})
})
