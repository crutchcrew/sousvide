import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as tabs from '#/features/channel/server/tabs'
import * as playlistHead from '#/features/library/server/playlist'
import * as youtubePlaylist from '#/features/library/server/youtube-playlist-document'
import * as searchLoader from '#/features/search/server/load'

import { GET as channel } from './channels/[id]'
import { GET as channelTab } from './channels/[id]/[tab]'
import { GET as playlist } from './playlists/[playlistId]/index'
import { GET as search } from './search'

type Context = Parameters<typeof channelTab>[0]

function ctx(path: string, params: Record<string, string>): Context {
	// SAFETY: route handlers read only request, params and locals.user from the Astro context.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Partial Astro context double.
	return {
		request: new Request(`https://video.example${path}`),
		params,
		locals: { user: null },
		clientAddress: '127.0.0.1',
	} as Context
}

async function call(handler: typeof channelTab, path: string, params: Record<string, string>) {
	const response = await handler(ctx(path, params))
	const body: unknown = await response.json()

	return { status: response.status, body }
}

const channelId = 'UCroutesxxxxxxxxxxxxxxxx'

describe('_native', () => {
	afterEach(() => {
		mock.restore()
	})

	it('rejects invalid ids with the native error shape', async () => {
		const channelStatus = await call(channel, '/api/channels/x', { id: 'x' })
		const playlistStatus = await call(playlist, '/api/playlists/x', { id: 'x' })

		expect([channelStatus.status, playlistStatus.status]).toEqual([400, 400])
	})

	it('serves the channel tabs with sort', async () => {
		const load = spyOn(tabs, 'getChannelTab').mockResolvedValue({ items: [], continuation: null })

		const tab = await call(channelTab, `/api/channels/${channelId}/videos?sort=popular`, {
			id: channelId,
			tab: 'videos',
		})

		const badSort = await call(channelTab, '/x?sort=bad', { id: channelId, tab: 'videos' })
		const badTab = await call(channelTab, '/x', { id: channelId, tab: 'bogus' })

		expect(tab).toEqual({ status: 200, body: { items: [], nextCursor: null } })
		expect(load.mock.calls).toEqual([
			[channelId, 'videos', { continuation: undefined, sortBy: 'popular' }],
		])
		expect([badSort.status, badTab.status]).toEqual([400, 400])
	})

	it('searches with the compat filters and requires q', async () => {
		const load = spyOn(searchLoader, 'loadSearchPage').mockResolvedValue({
			items: [],
			hasMore: false,
		})

		const found = await call(search, '/api/search?q=cats&type=video', {})
		const missing = await call(search, '/api/search', {})

		expect(found).toEqual({ status: 200, body: { items: [], nextCursor: null } })
		expect(load.mock.calls[0]?.[0]).toMatchObject({ query: 'cats', filters: { type: 'video' } })
		expect(missing.status).toBe(400)
	})

	it('serves a YouTube playlist document when no library playlist matches', async () => {
		spyOn(playlistHead, 'readPlaylistHead').mockReturnValue(null)

		const load = spyOn(youtubePlaylist, 'getYoutubePlaylistPage').mockResolvedValue(
			// oxlint-disable-next-line typescript/no-unsafe-argument -- Partial document double: the route only forwards it.
			Object.assign(Object.create(null), {
				id: 'PLroute',
				authorImage: null,
				thumbnail: null,
				videos: [],
				nextCursor: null,
			}),
		)

		const found = await call(playlist, '/api/playlists/PLroute', { playlistId: 'PLroute' })

		expect(found).toEqual({
			status: 200,
			body: {
				id: 'PLroute',
				authorImage: null,
				thumbnail: null,
				videos: [],
				nextCursor: null,
				viewer: null,
			},
		})
		expect(load.mock.calls).toEqual([['PLroute', undefined]])
	})
})
