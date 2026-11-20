import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as v from 'valibot'

import * as channelDocument from '#/features/channel/server/document'
import * as searchLoader from '#/features/search/server/load'
import { feedCardFactory } from '#tests/factories/feed-card'
import { apiContextStub } from '#tests/setup/astro'

import { GET as channel } from './channels/[id]'
import { GET as search } from './search'

async function call(handler: typeof channel, path: string, params: Record<string, string>) {
	const request = new Request(`https://video.example${path}`)
	const response = await handler(apiContextStub(request, { params }))
	const body: unknown = await response.json()

	return { status: response.status, body }
}

const channelId = 'UCroutesxxxxxxxxxxxxxxxx'

const channelImage = v.object({ url: v.string(), width: v.number() })

const channelVideo = v.object({ thumbnailUrl: v.string() })

const channelSchema = v.object({
	avatarUrl: v.string(),
	bannerUrl: v.string(),
	authorThumbnails: v.array(channelImage),
	authorBanners: v.array(channelImage),
	latestVideos: v.array(channelVideo),
})

const nullableUrl = v.nullable(v.string())

const searchItem = v.object({
	thumbnailUrl: v.optional(nullableUrl),
	avatarUrl: v.optional(nullableUrl),
	channel: v.optional(v.object({ avatarUrl: nullableUrl })),
})

const searchEntry = v.object({ item: searchItem })

const searchSchema = v.object({ items: v.array(searchEntry) })

describe('_native images', () => {
	afterEach(() => {
		mock.restore()
	})

	it('serves the channel document with signed avatars, banners and thumbnails', async () => {
		const profile: channelDocument.ChannelDocument = {
			id: channelId,
			handle: 'alice',
			displayName: 'Alice',
			avatarUrl: 'https://yt3.googleusercontent.com/alice=s900-c-k-c0x00ffffff-no-rj',
			bannerUrl:
				'https://yt3.googleusercontent.com/banner=w1060-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj',
			description: '',
			subscribers: null,
			videos: null,
			hasVideos: true,
			hasStreams: false,
			hasShorts: false,
			hasPlaylists: false,
			hasPodcasts: false,
			hasReleases: false,
			hasShows: false,
			hasPosts: false,
			hasSearch: true,
			about: null,
			authorBanners: [],
			authorThumbnails: [],
			verified: false,
			tags: [],
			joined: 0,
			totalViews: 0,
			isFamilyFriendly: true,
			allowedRegions: [],
			latestVideos: [
				{
					id: 'dQw4w9WgXcQ',
					channelId,
					title: 'Dinner',
					type: 'video',
					typeConfirmed: true,
					membersOnly: false,
					durationSeconds: 60,
					scheduledAt: null,
					views: 1,
					uploadedAt: 1_700_000_000_000,
					dateExact: true,
				},
			],
			relatedChannels: [],
			tabs: ['videos'],
		}

		spyOn(channelDocument, 'getChannelDocument').mockResolvedValue(profile)
		const { status, body } = await call(channel, `/api/channels/${channelId}`, { id: channelId })
		const text = JSON.stringify(body)
		const document = v.parse(channelSchema, body)

		expect(status).toBe(200)
		expect(document.avatarUrl).toStartWith('https://video.example/ggpht/alice=s176?')
		expect(document.bannerUrl).toStartWith('https://video.example/ggpht/banner=w1060?')
		expect(document.authorThumbnails.map((item) => item.width)).toEqual([32, 48, 76, 100, 176, 512])

		for (const avatar of document.authorThumbnails) {
			expect(avatar.url).toStartWith(`https://video.example/ggpht/alice=s${avatar.width}?`)
		}

		expect(document.authorBanners.map((item) => item.width)).toEqual([2560, 2120, 1060, 512])

		for (const banner of document.authorBanners) {
			expect(banner.url).toStartWith(`https://video.example/ggpht/banner=w${banner.width}?`)
		}

		expect(document.latestVideos[0]?.thumbnailUrl).toStartWith(
			'https://video.example/vi/dQw4w9WgXcQ/hqdefault.jpg?',
		)
		expect(text).not.toMatch(/ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u)
	})

	it('searches with signed avatars and thumbnails, signed or null for a playlist', async () => {
		const card = feedCardFactory.build({
			id: 'dQw4w9WgXcQ',
			channel: {
				id: channelId,
				handle: null,
				displayName: 'Alice',
				avatarUrl: 'https://yt3.ggpht.com/alice=s88-c-k-c0x00ffffff-no-rj',
			},
		})

		const playlistItem = {
			title: 'Mix',
			author: 'Alice',
			authorId: channelId,
			verified: false,
			videoCount: 2,
			videos: [],
		}

		spyOn(searchLoader, 'loadSearchPage').mockResolvedValue({
			items: [
				{ kind: 'video', item: card },
				{
					kind: 'channel',
					item: {
						id: channelId,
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
						...playlistItem,
						id: 'PLraw',
						thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg?sqp=x',
					},
				},
				{ kind: 'playlist', item: { ...playlistItem, id: 'PLnull', thumbnailUrl: null } },
			],
			hasMore: false,
		})

		const { status, body } = await call(search, '/api/search?q=cats', {})
		const { items } = v.parse(searchSchema, body)

		expect(status).toBe(200)
		expect(items[0]?.item.thumbnailUrl).toStartWith(
			'https://video.example/vi/dQw4w9WgXcQ/hqdefault.jpg?',
		)
		expect(items[0]?.item.channel?.avatarUrl).toStartWith('https://video.example/ggpht/alice=s176?')
		expect(items[1]?.item.avatarUrl).toStartWith('https://video.example/ggpht/alice=s176?')
		expect(items[2]?.item.thumbnailUrl).toStartWith(
			'https://video.example/vi/aaaaaaaaaaa/hqdefault.jpg?',
		)
		expect(items[3]?.item.thumbnailUrl).toBeNull()
		expect(JSON.stringify(body)).not.toMatch(
			/ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u,
		)
	})
})
