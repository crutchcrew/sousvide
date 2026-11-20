import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'

import * as tabs from '#/features/channel/server/tabs'
import * as community from '#/features/search/server/community'
import { searchCursor } from '#/features/search/server/cursor'
import { cursorKind, encodeCursor } from '#/server/cursor'
import { apiContextStub } from '#tests/setup/astro'

import { GET as channelTab } from './[tab]'

const id = 'UCroutesxxxxxxxxxxxxxxxx'

const tokenSchema = type({ token: 'string' })

/* Every tab the channel tab loader serves; `posts` has its own loader and its own cases below. */
const FEED_TABS = [
	'videos',
	'shorts',
	'streams',
	'playlists',
	'releases',
	'podcasts',
	'shows',
	'courses',
] as const

async function call(tab: string, query = '') {
	const request = new Request(`https://video.example/api/channels/${id}/${tab}${query}`)
	const response = await channelTab(apiContextStub(request, { params: { id, tab } }))

	return { status: response.status, body: await response.json() }
}

describe('GET /api/channels/:id/:tab paging', () => {
	afterEach(() => {
		mock.restore()
	})

	describe.each(FEED_TABS)('on the %s tab', (tab) => {
		it("hands YouTube's token to the next page, and ends with a null nextCursor", async () => {
			const load = spyOn(tabs, 'getChannelTab')
				.mockResolvedValueOnce({ items: [], continuation: 'token-2' })
				.mockResolvedValueOnce({ items: [], continuation: null })

			const first = await call(tab)
			const { nextCursor } = type({ nextCursor: /^sv1\./u }).assert(first.body)
			const last = await call(tab, `?cursor=${nextCursor}`)

			expect(last).toEqual({ status: 200, body: { items: [], nextCursor: null } })
			expect(load.mock.calls.map((args) => args[2]?.continuation)).toEqual([undefined, 'token-2'])
		})

		it.each([
			['a raw YouTube token', '4qmFsgKrCBIYVUNyb3V0ZXN4eHh4'],
			[
				'a cursor of another tab',
				encodeCursor(
					cursorKind(`channel-${tab === 'videos' ? 'shorts' : 'videos'}:${id}`, tokenSchema),
					{ token: 'token-2' },
				),
			],
		])('answers 400 INVALID_CURSOR for %s', async (_name, cursor) => {
			const load = spyOn(tabs, 'getChannelTab')

			expect(await call(tab, `?cursor=${cursor}`)).toEqual({
				status: 400,
				body: { error: { code: 'INVALID_CURSOR', message: 'Invalid cursor' } },
			})
			expect(load).not.toHaveBeenCalled()
		})
	})

	it("hands YouTube's token to the next page of the posts tab, and ends with a null nextCursor", async () => {
		const posts = { authorId: id, singlePost: false, posts: [] }

		const load = spyOn(community, 'getCommunityPage')
			.mockResolvedValueOnce({ ...posts, continuation: 'token-2' })
			.mockResolvedValueOnce({ ...posts, continuation: null })

		const first = await call('posts')
		const { nextCursor } = type({ nextCursor: /^sv1\./u }).assert(first.body)
		const last = await call('posts', `?cursor=${nextCursor}`)

		expect(last).toEqual({ status: 200, body: { items: [], nextCursor: null } })
		expect(load.mock.calls).toEqual([
			[id, null],
			[id, 'token-2'],
		])
	})

	it.each([
		['a search cursor', encodeCursor(searchCursor, { page: 2 })],
		[
			"a cursor of another channel's videos tab",
			encodeCursor(cursorKind('channel-videos:UCotherxxxxxxxxxxxxxxxxx', tokenSchema), {
				token: 'token-2',
			}),
		],
		[
			'a cursor of the posts tab',
			encodeCursor(cursorKind(`channel-posts:${id}`, tokenSchema), { token: 'token-2' }),
		],
	])('answers 400 INVALID_CURSOR on the videos tab for %s', async (_name, cursor) => {
		const load = spyOn(tabs, 'getChannelTab')

		expect(await call('videos', `?cursor=${cursor}`)).toEqual({
			status: 400,
			body: { error: { code: 'INVALID_CURSOR', message: 'Invalid cursor' } },
		})
		expect(load).not.toHaveBeenCalled()
	})

	it.each([
		['a raw YouTube token', '4qmFsgKrCBIYVUNyb3V0ZXN4eHh4'],
		[
			'a cursor of the videos tab',
			encodeCursor(cursorKind(`channel-videos:${id}`, tokenSchema), { token: 'token-2' }),
		],
	])('answers 400 INVALID_CURSOR on the posts tab for %s', async (_name, cursor) => {
		const load = spyOn(community, 'getCommunityPage')

		expect(await call('posts', `?cursor=${cursor}`)).toEqual({
			status: 400,
			body: { error: { code: 'INVALID_CURSOR', message: 'Invalid cursor' } },
		})
		expect(load).not.toHaveBeenCalled()
	})
})
