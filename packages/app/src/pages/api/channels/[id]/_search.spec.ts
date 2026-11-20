import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'

import * as channelSearch from '#/features/search/server/channel-search'
import { channelSearchCursor, searchCursor } from '#/features/search/server/cursor'
import { encodeCursor } from '#/server/cursor'
import { db } from '#/server/db'
import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { toUser, type User } from '#/server/user'
import { feedCardFactory } from '#tests/factories/feed-card'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { apiContextStub } from '#tests/setup/astro'

import { GET as channelSearchRoute } from './search'

const id = 'UCroutesxxxxxxxxxxxxxxxx'

/** An account with one video in its history at 23 seconds. */
async function seedViewer() {
	const viewerId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

	const row = await userRowFactory
		.transient({ db })
		.create({ id: viewerId, username: `alice-${viewerId}` })

	db.insert(playlistsTable).values(systemPlaylists(row.id)).run()

	const video = await videoFactory.transient({ db }).create({ id: `${viewerId.slice(0, 8)}-cs` })

	await playlistVideoFactory.transient({ db }).create({
		playlistId: systemPlaylistId(row.id, 'history'),
		videoId: video.id,
		progress: 23,
	})

	return { aliceUser: toUser(row), watchedVideo: video }
}

const { aliceUser, watchedVideo } = await seedViewer()

async function call(query: string, channel = id, user: User | null = null) {
	const request = new Request(`https://video.example/api/channels/${channel}/search${query}`)

	const response = await channelSearchRoute(
		apiContextStub(request, { params: { id: channel }, locals: { user } }),
	)

	return { status: response.status, body: await response.json() }
}

describe('GET /api/channels/:id/search', () => {
	afterEach(() => {
		mock.restore()
	})

	describe('with a watched video among the matches', () => {
		beforeEach(() => {
			spyOn(channelSearch, 'searchChannelPage').mockResolvedValue({
				items: [
					{ kind: 'video', item: feedCardFactory.build({ id: watchedVideo.id }) },
					{ kind: 'video', item: feedCardFactory.build({ id: 'aaaaaaaaaaa' }) },
				],
				hasMore: false,
			})
		})

		it("attaches the progress to the viewer's videos, null to the others", async () => {
			expect(await call('?q=cats', id, aliceUser)).toMatchObject({
				status: 200,
				body: { items: [{ item: { progress: 23 } }, { item: { progress: null } }] },
			})
		})

		it('gives an anonymous caller null progress', async () => {
			expect(await call('?q=cats')).toMatchObject({
				body: { items: [{ item: { progress: null } }, { item: { progress: null } }] },
			})
		})
	})

	describe('paging', () => {
		it('names the next page in the cursor while YouTube has more matches', async () => {
			const load = spyOn(channelSearch, 'searchChannelPage')
				.mockResolvedValueOnce({ items: [], hasMore: true })
				.mockResolvedValueOnce({ items: [], hasMore: false })

			const first = await call('?q=cats')
			const { nextCursor } = type({ nextCursor: /^sv1\./u }).assert(first.body)
			const last = await call(`?q=cats&cursor=${nextCursor}`)

			expect(last).toEqual({ status: 200, body: { items: [], nextCursor: null } })
			expect(load.mock.calls).toEqual([
				[{ query: 'cats', channelId: id, page: 1 }],
				[{ query: 'cats', channelId: id, page: 2 }],
			])
		})

		it('answers a null nextCursor on the last page', async () => {
			spyOn(channelSearch, 'searchChannelPage').mockResolvedValue({ items: [], hasMore: false })

			expect(await call('?q=cats')).toEqual({ status: 200, body: { items: [], nextCursor: null } })
		})

		it.each([
			['a raw YouTube token', '4qmFsgKrCBIYVUNyb3V0ZXN4eHh4'],
			['a page number', '2'],
			['a search cursor', encodeCursor(searchCursor, { page: 2 })],
			[
				"another channel's cursor",
				encodeCursor(channelSearchCursor('UCotherxxxxxxxxxxxxxxxxx'), { page: 2 }),
			],
			['a cursor past the deepest page', encodeCursor(channelSearchCursor(id), { page: 10_001 })],
			['a cursor for the first page', encodeCursor(channelSearchCursor(id), { page: 1 })],
		])('answers 400 INVALID_CURSOR for %s', async (_name, cursor) => {
			const load = spyOn(channelSearch, 'searchChannelPage')

			expect(await call(`?q=cats&cursor=${cursor}`)).toEqual({
				status: 400,
				body: { error: { code: 'INVALID_CURSOR', message: 'Invalid cursor' } },
			})
			expect(load).not.toHaveBeenCalled()
		})
	})

	it('signs the avatars and playlist thumbnails of the matches', async () => {
		spyOn(channelSearch, 'searchChannelPage').mockResolvedValue({
			items: [
				{
					kind: 'channel',
					item: {
						id,
						handle: 'alice',
						displayName: 'Alice',
						avatarUrl: 'https://yt3.ggpht.com/alice=s88-c-k-c0x00ffffff-no-rj',
						subscriberCountText: '',
						videoCountText: '',
						descriptionSnippet: '',
					},
				},
				{
					kind: 'playlist',
					item: {
						id: 'PLsearch',
						title: 'Mix',
						thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg?sqp=x',
						author: 'Alice',
						authorId: id,
						verified: false,
						videoCount: 2,
						videos: [],
					},
				},
			],
			hasMore: false,
		})

		const { body } = await call('?q=alice')

		const { items } = type({
			items: type({ item: { 'avatarUrl?': 'string', 'thumbnailUrl?': 'string' } }).array(),
		}).assert(body)

		expect(items[0]?.item.avatarUrl).toMatch(/^https:\/\/video\.example\/ggpht\/alice=s176\?/u)
		expect(items[1]?.item.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/vi\/aaaaaaaaaaa\/hqdefault\.jpg\?/u,
		)
		expect(JSON.stringify(body)).not.toMatch(
			/ytimg\.com|googleusercontent\.com|ggpht\.com|\/img\//u,
		)
	})

	it.each(['', '?q=', `?q=${'a'.repeat(201)}`])('returns 400 for the query %#', async (query) => {
		const { status } = await call(query)

		expect(status).toBe(400)
	})

	it('returns 400 for an invalid channel id', async () => {
		expect(await call('?q=cats', 'x')).toEqual({
			status: 400,
			body: { error: { code: 'INVALID_CHANNEL_ID', message: 'Invalid channel id' } },
		})
	})
})
