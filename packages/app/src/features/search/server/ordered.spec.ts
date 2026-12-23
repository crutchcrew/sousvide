import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser, type Innertube } from 'youtubei.js'

import { getYoutubeRequestCount } from '#/server/cache'
import * as youtubeModule from '#/server/youtube'
import * as rotation from '#/server/youtube-proxy-rotation'
import {
	youtubeLockupFactory,
	youtubeSearchChannelFactory,
	youtubeSearchVideoFactory,
} from '#tests/factories/youtube'
import { sorryError } from '#tests/helpers/proxy-rotation'

import { defaultFilters, toYtParams } from './filters'
import { searchItemsPage } from './ordered'
import { searchItems } from './search'

describe('ordered', () => {
	// These tests replace only the client method used by searchItems.
	afterEach(() => {
		mock.restore()
	})

	it('preserves mixed renderer order and counts one request; first page is cached', async () => {
		const response = Parser.parseResponse({
			contents: {
				twoColumnSearchResultsRenderer: {
					primaryContents: {
						sectionListRenderer: {
							contents: [
								{
									itemSectionRenderer: {
										contents: [
											youtubeSearchChannelFactory.build(),
											youtubeSearchVideoFactory.transient({ id: 'search00001' }).build(),
											youtubeLockupFactory
												.transient({
													id: 'PLordered',
													contentType: 'PLAYLIST',
													metadataParts: ['Author', '12 videos'],
												})
												.build(),
											youtubeLockupFactory
												.transient({ id: 'short000001', contentType: 'SHORT' })
												.build(),
										],
									},
								},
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
		const before = getYoutubeRequestCount()
		const args = { query: 'ordered-cache-test', sp: toYtParams(defaultFilters()) }
		const items = await searchItems(args)
		await searchItems(args)
		expect({
			kinds: items.map((item) => item.kind),
			calls: execute.mock.calls,
			requests: getYoutubeRequestCount() - before,
		}).toEqual({
			kinds: ['channel', 'video', 'playlist', 'shorts'],
			calls: [['/search', { query: args.query, params: args.sp, parse: true }]],
			requests: 1,
		})
	})

	it('skips a playlist lockup without an id', async () => {
		const response = Parser.parseResponse({
			contents: {
				twoColumnSearchResultsRenderer: {
					primaryContents: {
						sectionListRenderer: {
							contents: [
								{
									itemSectionRenderer: {
										contents: [
											youtubeLockupFactory.transient({ id: '', contentType: 'PLAYLIST' }).build(),
											youtubeSearchVideoFactory.transient({ id: 'search00002' }).build(),
										],
									},
								},
							],
						},
					},
				},
			},
		})

		// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-search-only client stub cannot implement the unused private client surface.
		const searchClient = {
			actions: { execute: mock().mockResolvedValue(response) },
		} as unknown as Innertube

		spyOn(youtubeModule, 'youtube').mockResolvedValue(searchClient)

		const items = await searchItems({
			query: 'playlist-without-id',
			sp: toYtParams(defaultFilters()),
		})

		expect(items.map((item) => item.kind)).toEqual(['video'])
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

		const execute = mock().mockRejectedValueOnce(sorryError()).mockResolvedValue(response)
		// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-search-only client stub cannot implement the unused private client surface.
		const searchClient = { actions: { execute } } as unknown as Innertube
		const client = spyOn(youtubeModule, 'youtube').mockResolvedValue(searchClient)
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

		const items = await searchItems({ query: 'refused-address', sp: toYtParams(defaultFilters()) })

		expect(items.map((item) => item.kind)).toEqual(['video'])
		expect(request).toHaveBeenCalledTimes(1)
		// The rotation reset the client, so the retry has to ask for the new one.
		expect(client).toHaveBeenCalledTimes(2)
	})

	it('does not cache later pages', async () => {
		const response = Parser.parseResponse({
			contents: {
				twoColumnSearchResultsRenderer: {
					primaryContents: {
						sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [] } }] },
					},
				},
			},
		})

		const execute = mock().mockResolvedValue(response)
		// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-search-only client stub cannot implement the unused private client surface.
		const searchClient = { actions: { execute } } as unknown as Innertube
		spyOn(youtubeModule, 'youtube').mockResolvedValue(searchClient)
		const args = { query: 'later-pages', sp: toYtParams(defaultFilters(), 2) }
		await searchItems(args)
		await searchItems(args)
		expect(execute).toHaveBeenCalledTimes(2)
	})

	describe('searchItemsPage', () => {
		const continuation = {
			continuationItemRenderer: {
				continuationEndpoint: { continuationCommand: { token: 'next-page' } },
			},
		}

		const video = youtubeSearchVideoFactory.transient({ id: 'search00003' }).build()

		it.each([
			{
				page: 'a continuation after its results',
				results: [video],
				trailing: [continuation],
				hasMore: true,
			},
			{ page: 'no continuation', results: [video], trailing: [], hasMore: false },
			{
				page: 'a continuation but no results',
				results: [],
				trailing: [continuation],
				hasMore: false,
			},
		])('reports hasMore for a page with $page', async ({ results, trailing, hasMore }) => {
			const response = Parser.parseResponse({
				contents: {
					twoColumnSearchResultsRenderer: {
						primaryContents: {
							sectionListRenderer: {
								contents: [{ itemSectionRenderer: { contents: results } }, ...trailing],
							},
						},
					},
				},
			})

			// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-search-only client stub cannot implement the unused private client surface.
			const searchClient = {
				actions: { execute: mock().mockResolvedValue(response) },
			} as unknown as Innertube

			spyOn(youtubeModule, 'youtube').mockResolvedValue(searchClient)

			const page = await searchItemsPage({ query: 'more', sp: toYtParams(defaultFilters(), 2) })

			expect({ count: page.items.length, hasMore: page.hasMore }).toEqual({
				count: results.length,
				hasMore,
			})
		})
	})
})
