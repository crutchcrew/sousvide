import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import * as v from 'valibot'

import * as searchLoader from '#/features/search/server/load'
import { feedCardFactory } from '#tests/factories/feed-card'
import { apiContextStub } from '#tests/setup/astro'

import { GET as search } from './search'

const channelId = 'UCroutesxxxxxxxxxxxxxxxx'

const nullableUrl = v.nullable(v.string())

const channelAvatar = v.object({ avatarUrl: nullableUrl })

const searchItem = v.object({
	type: v.optional(v.string()),
	title: v.optional(v.string()),
	thumbnailUrl: v.optional(nullableUrl),
	avatarUrl: v.optional(nullableUrl),
	channel: v.optional(channelAvatar),
})

const searchEntry = v.object({ kind: v.string(), item: searchItem })

const searchSchema = v.object({ items: v.array(searchEntry) })

const RAW_IMAGE_HOST = /ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u

const aliceCard = feedCardFactory.build({
	channel: {
		id: channelId,
		handle: null,
		displayName: 'Alice',
		avatarUrl: 'https://yt3.ggpht.com/alice=s88-c-k-c0x00ffffff-no-rj',
	},
})

/** One of each result kind, with the image cases the signing must handle. */
const results: Awaited<ReturnType<typeof searchLoader.loadSearchPage>>['items'] = [
	{ kind: 'shorts', item: { ...aliceCard, id: 'aaaaaaaaaaa', type: 'short' } },
	{ kind: 'video', item: { ...aliceCard, id: 'bbbbbbbbbbb', type: 'station' } },
	{
		kind: 'hashtag',
		item: { title: '#cats', url: '/hashtag/cats', videoCount: 3, channelCount: 2 },
	},
	{
		kind: 'playlist',
		item: {
			id: 'PLart',
			title: 'Mix',
			author: 'Alice',
			authorId: channelId,
			verified: false,
			videoCount: 2,
			videos: [],
			thumbnailUrl: 'https://yt3.ggpht.com/art=s640-c-k-c0x00ffffff-no-rj',
		},
	},
	{
		kind: 'channel',
		item: {
			id: channelId,
			handle: 'alice',
			displayName: 'Alice',
			avatarUrl: null,
			subscriberCountText: '',
			videoCountText: '',
			descriptionSnippet: '',
		},
	},
]

async function searchBody() {
	const request = new Request('https://video.example/api/search?q=cats')
	const response = await search(apiContextStub(request))
	const text = await response.text()
	const { items } = v.parse(searchSchema, JSON.parse(text))

	return { items, text }
}

describe('GET /api/search image URLs by result kind', () => {
	let loadSearchPage: Mock<typeof searchLoader.loadSearchPage>

	beforeEach(() => {
		loadSearchPage = spyOn(searchLoader, 'loadSearchPage').mockResolvedValue({
			items: results,
			hasMore: false,
		})
	})

	afterEach(() => {
		loadSearchPage.mockRestore()
	})

	it('signs the thumbnail and avatar of a short', async () => {
		const { items } = await searchBody()
		const short = items[0].item

		expect(short.type).toBe('short')
		expect(short.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/vi\/aaaaaaaaaaa\/hqdefault\.jpg\?sve=\d+&sigh=/u,
		)
		expect(short.channel?.avatarUrl).toStartWith('https://video.example/ggpht/alice=s176?')
	})

	it('signs a station like any video', async () => {
		const { items } = await searchBody()
		const station = items[1].item

		expect(station.type).toBe('station')
		expect(station.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/vi\/bbbbbbbbbbb\/hqdefault\.jpg\?sve=\d+&sigh=/u,
		)
	})

	it('passes a hashtag through, which has no image', async () => {
		const { items } = await searchBody()

		expect(items[2]).toMatchObject({ kind: 'hashtag', item: { title: '#cats' } })
	})

	it('signs a playlist cover that is a yt3 picture as a 320 px ggpht URL', async () => {
		const { items } = await searchBody()

		expect(items[3].item.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/ggpht\/art=s320[^?]*\?sve=\d+&sigh=/u,
		)
	})

	it('gives a channel without an avatar a null avatarUrl', async () => {
		const { items } = await searchBody()

		expect(items[4].item.avatarUrl).toBeNull()
	})

	it('carries no raw host or /img/ URL anywhere in the body', async () => {
		const { text } = await searchBody()

		expect(text).not.toMatch(RAW_IMAGE_HOST)
	})
})
