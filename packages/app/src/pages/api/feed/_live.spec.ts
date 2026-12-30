import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'

import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import * as dearrowTitles from '#/server/dearrow-titles'
import * as importWarming from '#/server/import-warming'
import type { User } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { uploadFactory, videoFactory } from '#tests/factories/video'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler, GET } from './live'

const { db } = createTestDb()

const HOUR = 60 * 60 * 1000

const PAGE_SIZE = 60

const card = type({
	id: 'string',
	thumbnailUrl: 'string',
	channel: { avatarUrl: type('string').or('null') },
})

const liveDocument = type({
	items: card.array(),
	live: card.array(),
	caughtUp: 'boolean',
	subscriptionCount: 'number',
	importing: type({ phase: 'string', 'done?': 'number', 'total?': 'number' }).or('null'),
	nextCursor: 'string | null',
})

async function get(
	user: User,
	query = '',
	fetchStreams?: Parameters<typeof createGetHandler>[1],
): Promise<Response> {
	const request = new Request(`https://video.example/api/feed/live${query}`)

	const response = await createGetHandler(
		db,
		fetchStreams,
	)(apiContextStub(request, { locals: { user } }))

	return response
}

async function getDocument(
	user: User,
	query = '',
	fetchStreams?: Parameters<typeof createGetHandler>[1],
): Promise<typeof liveDocument.infer> {
	const response = await get(user, query, fetchStreams)

	return liveDocument.assert(await response.json())
}

describe('GET /api/feed/live', () => {
	describeAuthz([{ method: 'GET', path: '/api/feed/live', handler: GET }])

	describe('with a live stream and past streams', () => {
		it('lists the stream live and the VODs as items, uncached and with signed images', async () => {
			const carolUser = await userRowFactory.transient({ db }).create({ displayName: 'Carol' })

			const liveChannel = await channelFactory.transient({ db }).create({
				refreshedAt: new Date(),
				avatarUrl: 'https://yt3.ggpht.com/live=s88-c-k-c0x00ffffff-no-rj',
			})

			await subscriptionFactory
				.transient({ db })
				.create({ userId: carolUser.id, channelId: liveChannel.id })

			/* The stored count is the stream's total; who is watching comes from the fresh listing. */
			const stream = await videoFactory.transient({ db }).create({
				channelId: liveChannel.id,
				type: 'livestream',
				startedAt: new Date(),
				views: 23_890_468,
			})

			const vod = await videoFactory.transient({ db }).create({
				channelId: liveChannel.id,
				type: 'vod',
				publishedAt: new Date(Date.now() - HOUR),
			})

			await videoFactory
				.transient({ db })
				.create({ channelId: liveChannel.id, publishedAt: new Date(Date.now() - HOUR) })

			const fetchStreams = mock().mockResolvedValue([
				uploadFactory.build({
					id: stream.id,
					channelId: liveChannel.id,
					type: 'livestream',
					liveViewers: 7900,
				}),
			])

			using titleLookups = spyOn(dearrowTitles, 'withDeArrowTitles')
			const response = await get(carolUser, '', fetchStreams)
			const body = liveDocument.assert(await response.json())

			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(body).toMatchObject({
				caughtUp: false,
				subscriptionCount: 1,
				importing: null,
			})
			expect(body.live).toMatchObject([{ id: stream.id, views: 23_890_468, liveViewers: 7900 }])
			expect(body.items.map(({ id }) => id)).toEqual([vod.id])
			// The lookups share a queue, so the live stream's title has to be asked for first.
			expect(titleLookups.mock.calls.map(([, cards]) => cards.map(({ id }) => id))).toEqual([
				[stream.id],
				[vod.id],
			])
			expect(body.nextCursor).toBeNull()
			expect(body.live[0]?.thumbnailUrl).toMatch(
				new RegExp(`^https://video\\.example/vi/${stream.id}/hqdefault\\.jpg\\?`, 'u'),
			)
			expect(body.live[0]?.channel.avatarUrl).toMatch(
				/^https:\/\/video\.example\/ggpht\/live=s176\?/u,
			)
		})
	})

	describe('with a stored stream that has just ended', () => {
		it('lists it in the past streams of the same response', async () => {
			const daveUser = await userRowFactory.transient({ db }).create({ displayName: 'Dave' })

			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

			await subscriptionFactory
				.transient({ db })
				.create({ userId: daveUser.id, channelId: channel.id })

			const stream = await videoFactory
				.transient({ db })
				.create({ channelId: channel.id, type: 'livestream', startedAt: new Date() })

			// Upstream now lists the stream as a VOD; confirming the channel stores it as one.
			const fetchStreams = mock().mockResolvedValue([
				uploadFactory.build({
					id: stream.id,
					channelId: channel.id,
					type: 'vod',
					uploadedAt: Date.now() - HOUR,
				}),
			])

			const body = await getDocument(daveUser, '', fetchStreams)

			expect(body.live).toEqual([])
			expect(body.items.map(({ id }) => id)).toEqual([stream.id])
		})
	})

	describe('with more than a page of past streams', () => {
		it('pages with a cursor and leaves live empty after the first page', async () => {
			const daveUser = await userRowFactory.transient({ db }).create({ displayName: 'Dave' })
			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: daveUser.id, channelId: channel.id })

			const vods = await Promise.all(
				Array.from({ length: PAGE_SIZE + 1 }, async (_, index) => {
					const vod = await videoFactory.transient({ db }).create({
						channelId: channel.id,
						type: 'vod',
						publishedAt: new Date(Date.now() - (index + 1) * HOUR),
					})

					return vod
				}),
			)

			const stream = await videoFactory
				.transient({ db })
				.create({ channelId: channel.id, type: 'livestream', startedAt: new Date() })

			const fetchStreams = mock().mockResolvedValue([
				uploadFactory.build({ id: stream.id, channelId: channel.id, type: 'livestream' }),
			])

			const first = await getDocument(daveUser, '', fetchStreams)
			const second = await getDocument(daveUser, `?cursor=${first.nextCursor}`, fetchStreams)

			expect(first.items).toHaveLength(PAGE_SIZE)
			expect(first.live).toHaveLength(1)
			expect(first.nextCursor).toBeString()
			expect(second).toMatchObject({ live: [], caughtUp: false, nextCursor: null })
			expect(second.items.map(({ id }) => id)).toEqual([vods[PAGE_SIZE]?.id ?? ''])
			expect(fetchStreams).toHaveBeenCalledTimes(1)
		})
	})

	describe('with Hide watched on and every recent stream watched', () => {
		it('reports empty past streams as caught up, and not once the filter is off', async () => {
			const erinUser = await userRowFactory
				.transient({ db })
				.create({ preferences: { ...DEFAULT_PREFERENCES, hideWatched: true } })

			db.insert(playlistsTable).values(systemPlaylists(erinUser.id)).run()
			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: erinUser.id, channelId: channel.id })

			const watched = await videoFactory.transient({ db }).create({
				channelId: channel.id,
				type: 'vod',
				publishedAt: new Date(Date.now() - HOUR),
				duration: 100,
			})

			await playlistVideoFactory.transient({ db }).create({
				playlistId: systemPlaylistId(erinUser.id, 'history'),
				videoId: watched.id,
				progress: 100,
			})

			const filtered = await getDocument(erinUser)

			const unfiltered = await getDocument({
				...erinUser,
				preferences: { ...erinUser.preferences, hideWatched: false },
			})

			expect(filtered).toMatchObject({ items: [], caughtUp: true })
			expect(unfiltered.caughtUp).toBe(false)
			expect(unfiltered.items.map(({ id }) => id)).toEqual([watched.id])
		})
	})

	describe('without subscriptions', () => {
		it('answers with empty lists and a zero count', async () => {
			const frankUser = await userRowFactory.transient({ db }).create({ displayName: 'Frank' })

			const response = await get(frankUser)

			expect(await response.json()).toEqual({
				items: [],
				nextCursor: null,
				live: [],
				caughtUp: false,
				subscriptionCount: 0,
				importing: null,
			})
		})
	})

	describe('while an import warms the feed', () => {
		afterEach(() => {
			mock.restore()
		})

		it('answers with the progress and no feed work', async () => {
			const graceUser = await userRowFactory.transient({ db }).create({ displayName: 'Grace' })
			const channel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })
			await subscriptionFactory
				.transient({ db })
				.create({ userId: graceUser.id, channelId: channel.id })
			await videoFactory.transient({ db }).create({ channelId: channel.id, type: 'livestream' })

			spyOn(importWarming, 'warmingProgress').mockReturnValue({
				phase: 'channels',
				done: 1,
				total: 4,
			})

			const fetchStreams = mock()
			const body = await getDocument(graceUser, '', fetchStreams)

			expect(body).toEqual({
				items: [],
				nextCursor: null,
				live: [],
				caughtUp: false,
				subscriptionCount: 1,
				importing: { phase: 'channels', done: 1, total: 4 },
			})
			expect(fetchStreams).not.toHaveBeenCalled()
		})
	})
})
