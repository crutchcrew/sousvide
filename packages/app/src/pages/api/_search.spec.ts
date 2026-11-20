import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'

import { channelSearchCursor, searchCursor } from '#/features/search/server/cursor'
import * as searchLoader from '#/features/search/server/load'
import { encodeCursor } from '#/server/cursor'
import { db } from '#/server/db'
import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import * as limits from '#/server/limits'
import { toUser, type User } from '#/server/user'
import { feedCardFactory } from '#tests/factories/feed-card'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './search'

/** An account with one video in its history at 42 seconds. */
async function seedViewer() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	const row = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

	db.insert(playlistsTable).values(systemPlaylists(row.id)).run()

	const video = await videoFactory.transient({ db }).create({ id: `${id.slice(0, 8)}-wa` })

	await playlistVideoFactory.transient({ db }).create({
		playlistId: systemPlaylistId(row.id, 'history'),
		videoId: video.id,
		progress: 42,
	})

	return { aliceUser: toUser(row), watchedVideo: video }
}

const { aliceUser, watchedVideo } = await seedViewer()

async function call(query: string, user: User | null = null) {
	const request = new Request(`https://video.example/api/search${query}`)
	// oxlint-disable-next-line eslint/new-cap
	const response = await GET(apiContextStub(request, { locals: { user } }))

	return {
		status: response.status,
		retryAfter: response.headers.get('Retry-After'),
		body: await response.json(),
	}
}

describe('GET /api/search', () => {
	afterEach(() => {
		mock.restore()
	})

	describe('with a watched video among the results', () => {
		beforeEach(() => {
			spyOn(searchLoader, 'loadSearchPage').mockResolvedValue({
				items: [
					{ kind: 'video', item: feedCardFactory.build({ id: watchedVideo.id }) },
					{ kind: 'video', item: feedCardFactory.build({ id: 'aaaaaaaaaaa' }) },
				],
				hasMore: false,
			})
		})

		it("attaches the progress to the viewer's videos, null to the others", async () => {
			expect(await call('?q=cats', aliceUser)).toMatchObject({
				body: { items: [{ item: { progress: 42 } }, { item: { progress: null } }] },
			})
		})

		it('gives an anonymous caller null progress', async () => {
			expect(await call('?q=cats')).toMatchObject({
				body: { items: [{ item: { progress: null } }, { item: { progress: null } }] },
			})
		})
	})

	describe('paging', () => {
		it('names the next page in the cursor while YouTube has more results', async () => {
			const load = spyOn(searchLoader, 'loadSearchPage')
				.mockResolvedValueOnce({ items: [], hasMore: true })
				.mockResolvedValueOnce({ items: [], hasMore: false })

			const first = await call('?q=cats&type=video')
			const { nextCursor } = type({ nextCursor: /^sv1\./u }).assert(first.body)
			const last = await call(`?q=cats&type=video&cursor=${nextCursor}`)

			expect(last).toMatchObject({ status: 200, body: { items: [], nextCursor: null } })
			expect(load.mock.calls.map(([query]) => query)).toMatchObject([
				{ query: 'cats', page: 1, filters: { type: 'video' } },
				{ query: 'cats', page: 2, filters: { type: 'video' } },
			])
		})

		it('answers a null nextCursor on the last page', async () => {
			spyOn(searchLoader, 'loadSearchPage').mockResolvedValue({ items: [], hasMore: false })

			expect(await call('?q=cats')).toMatchObject({
				status: 200,
				body: { items: [], nextCursor: null },
			})
		})

		it('ignores the page parameter the route used to take', async () => {
			const load = spyOn(searchLoader, 'loadSearchPage').mockResolvedValue({
				items: [],
				hasMore: false,
			})

			await call('?q=cats&page=3')

			expect(load.mock.calls[0]?.[0]).toMatchObject({ page: 1 })
		})

		it.each([
			['a raw YouTube token', 'EpcDEgRjYXRzGo4DU0JTQ0FRdGtVWGMwZHpsWFoxaGpVWUlC'],
			['a page number', '2'],
			[
				'a channel search cursor',
				encodeCursor(channelSearchCursor('UC0000000000000000000000'), { page: 2 }),
			],
			['a cursor past the deepest page', encodeCursor(searchCursor, { page: 10_001 })],
		])('answers 400 INVALID_CURSOR for %s', async (_name, cursor) => {
			const load = spyOn(searchLoader, 'loadSearchPage')

			expect(await call(`?q=cats&cursor=${cursor}`)).toMatchObject({
				status: 400,
				body: { error: { code: 'INVALID_CURSOR', message: 'Invalid cursor' } },
			})
			expect(load).not.toHaveBeenCalled()
		})
	})

	it('answers 400 without a query', async () => {
		expect(await call('')).toMatchObject({ status: 400, body: { error: { code: 'BAD_REQUEST' } } })
	})

	it('spends the search bucket the search page spends, and answers 429 when it is empty', async () => {
		spyOn(searchLoader, 'loadSearchPage').mockResolvedValue({ items: [], hasMore: false })
		const spend = spyOn(limits, 'checkLimits').mockReturnValue(7)

		expect(await call('?q=cats', aliceUser)).toMatchObject({
			status: 429,
			retryAfter: '7',
			body: { error: { code: 'RATE_LIMITED' } },
		})
		expect(spend.mock.calls).toEqual([
			[[`user:${aliceUser.id}:search`, limits.LIMITS.search, `user:${aliceUser.id}`]],
		])
	})
})
