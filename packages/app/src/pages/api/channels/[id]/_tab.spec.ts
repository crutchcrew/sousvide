import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime, spyOn } from 'bun:test'

import { type } from 'arktype'

import * as tabs from '#/features/channel/server/tabs'
import * as community from '#/features/search/server/community'
import { db } from '#/server/db'
import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { toUser, type User } from '#/server/user'
import { feedCardFactory } from '#tests/factories/feed-card'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { apiContextStub } from '#tests/setup/astro'

import { GET as channelTab } from './[tab]'

const id = 'UCroutesxxxxxxxxxxxxxxxx'

/** An account with one video in its history at 17 seconds. */
async function seedViewer() {
	const viewerId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

	const row = await userRowFactory
		.transient({ db })
		.create({ id: viewerId, username: `alice-${viewerId}` })

	db.insert(playlistsTable).values(systemPlaylists(row.id)).run()

	const video = await videoFactory.transient({ db }).create({ id: `${viewerId.slice(0, 8)}-ta` })

	await playlistVideoFactory.transient({ db }).create({
		playlistId: systemPlaylistId(row.id, 'history'),
		videoId: video.id,
		progress: 17,
	})

	return { aliceUser: toUser(row), watchedVideo: video }
}

const { aliceUser, watchedVideo } = await seedViewer()

const RAW_IMAGES = /ytimg\.com|googleusercontent\.com|ggpht\.com|\/img\//u

async function call(tab: string, query = '', user: User | null = null) {
	const request = new Request(`https://video.example/api/channels/${id}/${tab}${query}`)

	const response = await channelTab(
		apiContextStub(request, { params: { id, tab }, locals: { user } }),
	)

	return { status: response.status, body: await response.json() }
}

describe('GET /api/channels/:id/:tab', () => {
	afterEach(() => {
		mock.restore()
		setSystemTime()
	})

	it.each(['releases', 'podcasts', 'shows', 'courses'] as const)(
		'serves the %s tab from the channel tab loader',
		async (tab) => {
			const load = spyOn(tabs, 'getChannelTab').mockResolvedValue({ items: [], continuation: null })

			expect(await call(tab, '?sort=popular')).toEqual({
				status: 200,
				body: { items: [], nextCursor: null },
			})

			expect(load.mock.calls).toEqual([[id, tab, { continuation: undefined, sortBy: 'popular' }]])
		},
	)

	describe('with a watched video on the tab', () => {
		beforeEach(() => {
			spyOn(tabs, 'getChannelTab').mockResolvedValue({
				items: [
					{ kind: 'video', item: feedCardFactory.build({ id: watchedVideo.id }) },
					{ kind: 'shorts', item: feedCardFactory.build({ id: 'bbbbbbbbbbb' }) },
				],
				continuation: null,
			})
		})

		it("attaches the progress to the viewer's videos and shorts", async () => {
			expect(await call('videos', '', aliceUser)).toMatchObject({
				status: 200,
				body: { items: [{ item: { progress: 17 } }, { kind: 'shorts', item: { progress: null } }] },
			})
		})

		it('gives an anonymous caller null progress', async () => {
			expect(await call('videos')).toMatchObject({
				body: { items: [{ item: { progress: null } }, { item: { progress: null } }] },
			})
		})
	})

	it('serves the posts tab in the native post shape', async () => {
		setSystemTime(new Date('2026-06-15T12:00:00Z'))

		spyOn(community, 'getCommunityPage').mockResolvedValue({
			authorId: id,
			singlePost: false,
			continuation: 'next',
			posts: [
				{
					id: 'Ugpost',
					author: 'Alice',
					authorId: id,
					authorImage: null,
					content: 'Hello',
					publishedText: '2 days ago',
					likeCount: '1.2K',
					replyCount: '3',
					attachment: null,
				},
			],
		})

		const found = await call('posts')
		const { nextCursor } = type({ nextCursor: /^sv1\./u }).assert(found.body)

		expect(found).toEqual({
			status: 200,
			body: {
				items: [
					{
						id: 'Ugpost',
						author: 'Alice',
						authorId: id,
						authorImage: null,
						content: 'Hello',
						publishedText: '2 days ago',
						published: '2026-06-13T12:00:00.000Z',
						likeCount: 1200,
						replyCount: 3,
						commentCount: 3,
						attachment: null,
					},
				],
				nextCursor,
			},
		})
	})

	it("serves video and playlist attachments with only this instance's URLs", async () => {
		const card = feedCardFactory.build({
			channel: { avatarUrl: 'https://yt3.ggpht.com/abc=s88-c-k-c0x00ffffff-no-rj' },
		})

		spyOn(community, 'getCommunityPage').mockResolvedValue({
			authorId: id,
			singlePost: false,
			continuation: null,
			posts: [
				{
					id: 'Ugvideo',
					author: 'Alice',
					authorId: id,
					authorImage: 'https://yt3.googleusercontent.com/me=s88-c-k-c0x00ffffff-no-rj',
					content: '',
					publishedText: 'now',
					likeCount: '0',
					replyCount: '0',
					attachment: { kind: 'video', item: card },
				},
				{
					id: 'Ugplaylist',
					author: 'Alice',
					authorId: id,
					authorImage: null,
					content: '',
					publishedText: 'now',
					likeCount: '0',
					replyCount: '0',
					attachment: {
						kind: 'playlist',
						item: {
							id: 'PLroute',
							title: 'Mix',
							thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg?sqp=x',
							author: 'Alice',
							authorId: id,
							verified: false,
							videoCount: 2,
							videos: [],
						},
					},
				},
			],
		})

		const { status, body } = await call('posts')
		const text = JSON.stringify(body)

		expect(status).toBe(200)
		expect(text).not.toMatch(RAW_IMAGES)
		expect(text).toContain('"thumbnailUrl":"https://video.example/vi/')
	})

	it('signs the thumbnail and the owner avatar of a videos tab item', async () => {
		const card = feedCardFactory.build({
			id: 'dQw4w9WgXcQ',
			channel: {
				id,
				handle: null,
				displayName: 'Alice',
				avatarUrl: 'https://yt3.ggpht.com/owner=s88-c-k-c0x00ffffff-no-rj',
			},
		})

		spyOn(tabs, 'getChannelTab').mockResolvedValue({
			items: [{ kind: 'video', item: card }],
			continuation: null,
		})

		const { status, body } = await call('videos')

		const { items } = type({
			items: type({
				kind: 'string',
				item: { thumbnailUrl: 'string', channel: { avatarUrl: 'string' } },
			}).array(),
		}).assert(body)

		expect(status).toBe(200)
		expect(items[0]?.item.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/vi\/dQw4w9WgXcQ\/hqdefault\.jpg\?/u,
		)
		expect(items[0]?.item.channel.avatarUrl).toMatch(
			/^https:\/\/video\.example\/ggpht\/owner=s176\?/u,
		)
		expect(JSON.stringify(body)).not.toMatch(RAW_IMAGES)
	})

	it('signs or nulls the thumbnail of every playlist on the playlists tab', async () => {
		const playlist = {
			title: 'Mix',
			author: 'Alice',
			authorId: id,
			verified: false,
			videoCount: 2,
			videos: [],
		}

		spyOn(tabs, 'getChannelTab').mockResolvedValue({
			items: [
				{
					kind: 'playlist',
					item: {
						...playlist,
						id: 'PLvideo',
						thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg?sqp=x',
					},
				},
				{
					kind: 'playlist',
					item: { ...playlist, id: 'PLpicture', thumbnailUrl: '/img/usr/art=w320' },
				},
				{
					kind: 'playlist',
					item: { ...playlist, id: 'PLunknown', thumbnailUrl: 'https://example.com/x.jpg' },
				},
				{ kind: 'playlist', item: { ...playlist, id: 'PLnone', thumbnailUrl: null } },
			],
			continuation: null,
		})

		const { body } = await call('playlists')

		const { items } = type({
			items: type({ item: { id: 'string', thumbnailUrl: 'string | null' } }).array(),
		}).assert(body)

		const [video, picture, unknown, none] = items

		expect(video.item.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/vi\/aaaaaaaaaaa\/hqdefault\.jpg\?sve=\d+&sigh=/u,
		)
		expect(picture.item.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/ggpht\/art=w320\?sve=\d+&sigh=/u,
		)
		expect([unknown.item.thumbnailUrl, none.item.thumbnailUrl]).toEqual([null, null])
		expect(JSON.stringify(body)).not.toMatch(RAW_IMAGES)
	})

	it.each(['bogus', 'community'])('returns 400 for the unknown tab %s', async (tab) => {
		expect(await call(tab)).toEqual({
			status: 400,
			body: { error: { code: 'BAD_REQUEST', message: 'Invalid tab' } },
		})
	})
})
