import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser, type Innertube } from 'youtubei.js'

import * as youtubeModule from '#/server/youtube'
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { channelSearchContinuation, searchChannelPage } from './channel-search'

describe('channel-search', () => {
	// Upstream spec/invidious/helpers_spec.cr at 57cc097.
	it('channel search token 0', () => {
		expect(channelSearchContinuation('UCXuqSBlHAE6Xw-yeJA0Tunw', '', 100)).toBe(
			'4qmFsgJqEhhVQ1h1cVNCbEhBRTZYdy15ZUpBMFR1bncaIEVnWnpaV0Z5WTJnd0FUZ0JZQUY2QkVkS2IxaTRBUUE9WgCaAilicm93c2UtZmVlZFVDWHVxU0JsSEFFNlh3LXllSkEwVHVud3NlYXJjaA%3D%3D',
		)
	})

	it('channel search token 1', () => {
		expect(
			channelSearchContinuation('UCXuqSBlHAE6Xw-yeJA0Tunw', 'По ожиशुपतिरपि子而時ஸ்றீனி', 0),
		).toBe(
			'4qmFsgKoARIYVUNYdXFTQmxIQUU2WHcteWVKQTBUdW53GiBFZ1p6WldGeVkyZ3dBVGdCWUFGNkJFZEJRVDI0QVFBPVo-0J_QviDQvtC20LjgpLbgpYHgpKrgpKTgpL_gpLDgpKrgpL_lrZDogIzmmYLgrrjgr43grrHgr4Dgrqngrr-aAilicm93c2UtZmVlZFVDWHVxU0JsSEFFNlh3LXllSkEwVHVud3NlYXJjaA%3D%3D',
		)
	})

	describe('searchChannelPage', () => {
		afterEach(() => {
			mock.restore()
		})

		const continuation = {
			continuationItemRenderer: {
				continuationEndpoint: { continuationCommand: { token: 'next-page' } },
			},
		}

		const video = youtubeSearchVideoFactory.transient({ id: 'chsearch001' }).build()

		it.each([
			{
				page: 'a continuation after its matches',
				matches: [video],
				trailing: [continuation],
				hasMore: true,
			},
			{ page: 'no continuation', matches: [video], trailing: [], hasMore: false },
			{
				page: 'a continuation but no matches',
				matches: [],
				trailing: [continuation],
				hasMore: false,
			},
		])('reports hasMore for a page with $page', async ({ matches, trailing, hasMore }) => {
			const response = Parser.parseResponse({
				onResponseReceivedActions: [
					{
						appendContinuationItemsAction: {
							continuationItems: [{ itemSectionRenderer: { contents: matches } }, ...trailing],
						},
					},
				],
			})

			// SAFETY: This fake implements the only client method used; youtubei.js's private fields and execute overloads prevent structural typing.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A parsed-browse-only client stub cannot implement the unused private client surface.
			const browseClient = {
				actions: { execute: mock().mockResolvedValue(response) },
			} as unknown as Innertube

			spyOn(youtubeModule, 'youtube').mockResolvedValue(browseClient)

			const page = await searchChannelPage({
				query: 'cats',
				channelId: 'UCXuqSBlHAE6Xw-yeJA0Tunw',
				page: 2,
			})

			expect({ count: page.items.length, hasMore: page.hasMore }).toEqual({
				count: matches.length,
				hasMore,
			})
		})
	})
})
