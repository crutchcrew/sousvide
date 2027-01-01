/** `GET` of a YouTube playlist; `_index.spec.ts` covers a library playlist. */

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { PlaylistNotFoundError } from '#/features/library/server/youtube-playlist'
import * as youtubePlaylist from '#/features/library/server/youtube-playlist-document'
import type { User } from '#/server/user'
import { feedCardFactory } from '#tests/factories/feed-card'
import { userFactory } from '#tests/factories/user'
import { answer, errorOf, type Answer } from '#tests/helpers/api'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './index'

const RAW_HOSTS = /ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u

const youtubeDocument = type({
	thumbnail: 'string',
	authorImage: 'string',
	nextCursor: 'string',
	videos: type({
		id: 'string',
		index: 'number',
		thumbnailUrl: 'string',
		channel: { avatarUrl: 'string' },
	}).array(),
})

const getPlaylist: APIRoute = GET

// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as it is.
function get(playlistId: string, query = '', user: User | null = null): Promise<Answer> {
	const request = new Request(`https://video.example/api/playlists/${playlistId}${query}`)

	return answer(getPlaylist(apiContextStub(request, { params: { playlistId }, locals: { user } })))
}

describe('GET /api/playlists/:playlistId for a YouTube playlist', () => {
	afterEach(() => {
		mock.restore()
	})

	it.each(['PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf', 'FLBJycsmduvYEL83R_U4JriQ'])(
		'opens %s, signs its art, author and video cards, and passes nextCursor on',
		async (id) => {
			const card = feedCardFactory.build({
				id: 'dQw4w9WgXcQ',
				channel: {
					id: 'UCuAXFkgsw1L7xaCfnd5JJOw',
					handle: null,
					displayName: 'Rick',
					avatarUrl: '/img/usr/rick=s48-c-k-c0x00ffffff-no-rj',
				},
			})

			const load = spyOn(youtubePlaylist, 'getYoutubePlaylistPage').mockResolvedValue({
				id,
				title: 'Mix',
				author: 'Rick',
				authorId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
				authorImage: '/img/usr/rick=s48-c-k-c0x00ffffff-no-rj',
				subtitle: null,
				description: '',
				descriptionHtml: '',
				thumbnail: '/img/dQw4w9WgXcQ/hqdefault.jpg',
				videoCount: 101,
				viewCount: 0,
				updated: 1_700_000_000,
				videos: [{ ...card, index: 0 }],
				nextCursor: 'sv1.next',
			})

			const { text } = await get(id, '?cursor=sv1.here')
			const body = youtubeDocument.assert(JSON.parse(text))

			expect(load.mock.calls).toEqual([[id, 'sv1.here']])
			expect(body).toMatchObject({
				nextCursor: 'sv1.next',
				videos: [{ id: 'dQw4w9WgXcQ', index: 0 }],
			})
			expect(body.thumbnail).toMatch(
				/^https:\/\/video\.example\/vi\/dQw4w9WgXcQ\/hqdefault\.jpg\?/u,
			)
			expect(body.authorImage).toMatch(/^https:\/\/video\.example\/ggpht\/rick=s176\?/u)
			expect(body.videos[0]?.channel.avatarUrl).toMatch(
				/^https:\/\/video\.example\/ggpht\/rick=s176\?/u,
			)
			expect(text).not.toMatch(RAW_HOSTS)
		},
	)

	it.each([
		[
			'a signed-in caller',
			userFactory.build(),
			{ owned: false, canEdit: false, canReorder: false },
		],
		['an anonymous one', null, null],
	])('tells %s that the playlist is not theirs', async (_, user, viewer) => {
		spyOn(youtubePlaylist, 'getYoutubePlaylistPage').mockResolvedValue({
			id: 'PLforeign0001',
			title: 'Mix',
			author: 'Rick',
			authorId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
			authorImage: null,
			subtitle: null,
			description: '',
			descriptionHtml: '',
			thumbnail: null,
			videoCount: 0,
			viewCount: 0,
			updated: 1_700_000_000,
			videos: [],
			nextCursor: null,
		})

		const { text } = await get('PLforeign0001', '', user)

		expect(JSON.parse(text)).toMatchObject({ viewer })
	})

	it("opens a channel's uploads for a channel id, and answers 404 when YouTube has none", async () => {
		const load = spyOn(youtubePlaylist, 'getYoutubePlaylistPage').mockRejectedValue(
			new PlaylistNotFoundError('UUuAXFkgsw1L7xaCfnd5JJOw'),
		)

		const { status, text } = await get('UCuAXFkgsw1L7xaCfnd5JJOw')

		expect([load.mock.calls, status, errorOf(text)]).toMatchObject([
			[['UUuAXFkgsw1L7xaCfnd5JJOw', undefined]],
			404,
			{ error: { code: 'PLAYLIST_NOT_FOUND' } },
		])
	})

	it.each([
		[404, 'PLAYLIST_NOT_FOUND', 'unknownplaylist01'],
		[400, 'INVALID_PLAYLIST_ID', 'not an id'],
	])('answers %i %s for the id %p', async (expected, code, id) => {
		const { status, text } = await get(id)

		expect([status, errorOf(text)]).toMatchObject([expected, { error: { code } }])
	})
})
