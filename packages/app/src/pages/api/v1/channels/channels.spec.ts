import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser } from 'youtubei.js'

import { channelTabItem } from '#/features/channel/server/tab-items'
import * as tabs from '#/features/channel/server/tabs'
import * as channelSearch from '#/features/search/server/channel-search'
import { assertContract } from '#/server/invidious/contracts/assert'
import {
	channelPlaylistsTabContract,
	channelTabContract,
	channelVideosTabContract,
} from '#/server/invidious/contracts/channel-tab'
import { searchContract } from '#/server/invidious/contracts/search'
import { youtubeLockupFactory } from '#tests/factories/youtube'

import { GET as tabGet, OPTIONS as tabOptions } from './[ucid]/[tab]'
import * as search from './[ucid]/search'

const id = 'UCroutesxxxxxxxxxxxxxxxx'

function context(query = '') {
	const url = new URL(`https://local.test/api/v1/channels/${id}/videos${query}`)

	return { request: new Request(url), url, params: { ucid: id }, locals: { user: null } }
}

type TabContext = ReturnType<typeof context>

/* Each tab was a route file of its own; the one route reads the tab from its path parameter. */
function tabEndpoint(tab: string) {
	return {
		async GET(ctx: TabContext, enabled?: boolean, publicMode?: boolean): Promise<Response> {
			const response = await tabGet({ ...ctx, params: { ucid: id, tab } }, enabled, publicMode)

			return response
		},
		OPTIONS: tabOptions,
	}
}

const videos = tabEndpoint('videos')

const shorts = tabEndpoint('shorts')

const streams = tabEndpoint('streams')

const playlists = tabEndpoint('playlists')

describe('channels', () => {
	afterEach(() => {
		mock.restore()
	})

	it.each([videos, shorts, streams])(
		'serves video tabs with CORS and raw continuations',
		async (endpoint) => {
			const node = Parser.parseItem(
				youtubeLockupFactory.transient({ title: 'Example', durationText: '1:23' }).build(),
			)

			const items = channelTabItem(node, false)
			const load = spyOn(tabs, 'getChannelTab').mockResolvedValue({ items, continuation: 'next' })

			// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
			const response = await endpoint.GET(
				context('?continuation=raw&sort_by=oldest&unknown=ok'),
				true,
				true,
			)

			const value = await response.json()
			assertContract(channelTabContract, value)
			expect(value).toMatchObject({
				videos: [{ title: 'Example', lengthSeconds: 83 }],
				continuation: 'next',
			})
			expect(load.mock.calls[0]?.[2]).toEqual({ continuation: 'raw', sortBy: 'oldest' })
			expect([response.status, response.headers.get('Access-Control-Allow-Origin')]).toEqual([
				200,
				'*',
			])
		},
	)

	it('serves playlist tabs using the shared playlist contract', async () => {
		spyOn(tabs, 'getChannelTab').mockResolvedValue({
			items: [
				{
					kind: 'playlist',
					item: {
						id: 'PLtest',
						title: 'Playlist',
						thumbnailUrl: null,
						author: '',
						authorId: id,
						verified: false,
						videoCount: 2,
						videos: [],
					},
				},
			],
			continuation: null,
		})
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const response = await playlists.GET(context(), true, true)
		const value = await response.json()
		assertContract(channelTabContract, value)
		expect(value).toMatchObject({ playlists: [{ playlistId: 'PLtest', videoCount: 2 }] })
	})

	it.each(['videos', 'shorts', 'streams', 'playlists', 'releases', 'podcasts', 'courses'])(
		'loads the %s tab named in the path',
		async (tab) => {
			const load = spyOn(tabs, 'getChannelTab').mockResolvedValue({ items: [], continuation: null })
			// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
			const response = await tabEndpoint(tab).GET(context(), true, true)
			const value = await response.json()
			assertContract(channelTabContract, value)
			expect([response.status, load.mock.calls[0]?.slice(0, 2)]).toEqual([200, [id, tab]])
		},
	)

	it('serves the shows tab in the playlists shape FreeTube reads', async () => {
		const show = {
			id: 'PLshow',
			title: 'Season 1',
			thumbnailUrl: null,
			author: 'Chef',
			authorId: id,
			verified: false,
			videoCount: 8,
			videos: [],
		}

		const load = spyOn(tabs, 'getChannelTab').mockResolvedValue({
			items: [{ kind: 'playlist', item: show }],
			continuation: 'next-shows',
		})

		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const response = await tabEndpoint('shows').GET(context('?continuation=raw'), true, true)
		const value: unknown = await response.json()

		assertContract(channelPlaylistsTabContract, value)
		expect({ value, calls: load.mock.calls }).toMatchObject({
			value: {
				playlists: [{ type: 'playlist', playlistId: 'PLshow', title: 'Season 1', videoCount: 8 }],
				continuation: 'next-shows',
			},
			calls: [[id, 'shows', { continuation: 'raw' }]],
		})
	})

	it('serves latest as the first page of videos, newest first, whatever the query asks', async () => {
		const node = Parser.parseItem(
			youtubeLockupFactory.transient({ title: 'Newest', durationText: '2:00' }).build(),
		)

		const load = spyOn(tabs, 'getChannelTab').mockResolvedValue({
			items: channelTabItem(node, false),
			continuation: 'next',
		})

		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const response = await tabEndpoint('latest').GET(
			context('?sort_by=oldest&continuation=raw'),
			true,
			true,
		)

		const value: unknown = await response.json()

		assertContract(channelVideosTabContract, value)
		expect({ value, calls: load.mock.calls }).toMatchObject({
			value: { videos: [{ title: 'Newest', lengthSeconds: 120 }], continuation: 'next' },
			calls: [[id, 'videos']],
		})
		expect(load.mock.calls[0]).toHaveLength(2)
	})

	it.each(['about', 'featured', ''])(
		'answers the unknown-path 404 for the tab "%s", whoever asks',
		async (tab) => {
			const load = spyOn(tabs, 'getChannelTab')
			// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
			const response = await tabEndpoint(tab).GET(context(), true, false)

			expect([response.status, await response.json(), load.mock.calls.length]).toEqual([
				404,
				{ error: 'Not found' },
				0,
			])
		},
	)

	it('searches the requested channel page and returns a bare array', async () => {
		const load = spyOn(channelSearch, 'searchChannelItems').mockResolvedValue([])
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const response = await search.GET(context('?q=hello&page=3&hl=fr'), true, true)
		const value = await response.json()
		assertContract(searchContract, value)
		expect({ value, calls: load.mock.calls }).toEqual({
			value: [],
			calls: [[{ query: 'hello', channelId: id, page: 3 }]],
		})
	})

	it('validates sorting and search before upstream requests', async () => {
		const load = spyOn(tabs, 'getChannelTab')
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const invalidSort = await videos.GET(context('?sort_by=invalid'), true, true)
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const invalidPage = await search.GET(context('?q=hello&page=0'), true, true)
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const missingQuery = await search.GET(context(), true, true)
		expect([
			invalidSort.status,
			invalidPage.status,
			missingQuery.status,
			load.mock.calls.length,
		]).toEqual([400, 400, 400, 0])
	})

	it('keeps routes behind the instance gate and exposes preflight when enabled', async () => {
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const disabled = await videos.GET(context(), false, true)
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const privateResponse = await videos.GET(context(), true, false)
		// oxlint-disable-next-line eslint/new-cap -- Astro exports uppercase HTTP handlers.
		const preflight = videos.OPTIONS(context(), true)
		expect([
			disabled.status,
			privateResponse.status,
			preflight.status,
			preflight.headers.get('Access-Control-Allow-Origin'),
		]).toEqual([404, 403, 204, '*'])
	})
})
