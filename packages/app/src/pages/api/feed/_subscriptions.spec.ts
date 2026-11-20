import { beforeAll, describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { encodeSubscriptionCursor } from '#/features/feed/server/feed'
import type { User } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler, GET } from './subscriptions'

const { db } = createTestDb()

const HOUR = 60 * 60 * 1000

const PAGE_SIZE = 60

const keyset = { publishedAt: 1_700_000_000_000, id: 'zzzzzzzzzzz' }

const pageDocument = type({
	tab: 'string',
	items: type({ id: 'string' }).array(),
	nextCursor: 'string | null',
})

describe('GET /api/feed/subscriptions', () => {
	describeAuthz([{ method: 'GET', path: '/api/feed/subscriptions', handler: GET }])

	describe('for a subscribed user', () => {
		const fixture = Promise.withResolvers<{
			aliceUser: User
			newestVideoId: string
			oldestVideoId: string
		}>()

		async function get(query = ''): Promise<Response> {
			const { aliceUser } = await fixture.promise
			const request = new Request(`http://localhost/api/feed/subscriptions${query}`)

			return createGetHandler(db)(apiContextStub(request, { locals: { user: aliceUser } }))
		}

		async function getPage(query = ''): Promise<typeof pageDocument.infer> {
			const response = await get(query)

			return pageDocument.assert(await response.json())
		}

		beforeAll(async () => {
			const aliceUser = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })
			const aliceChannel = await channelFactory.transient({ db }).create()

			await subscriptionFactory
				.transient({ db })
				.create({ userId: aliceUser.id, channelId: aliceChannel.id })

			const videos = await Promise.all(
				Array.from({ length: PAGE_SIZE + 1 }, async (_, index) => {
					const video = await videoFactory.transient({ db }).create({
						channelId: aliceChannel.id,
						publishedAt: new Date(Date.now() - (index + 1) * HOUR),
					})

					return video
				}),
			)

			fixture.resolve({
				aliceUser,
				newestVideoId: videos[0].id,
				oldestVideoId: videos[PAGE_SIZE].id,
			})
		})

		it('returns the first page of the latest tab with a cursor, uncached', async () => {
			const { newestVideoId } = await fixture.promise
			const response = await get()
			const body = pageDocument.assert(await response.json())

			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(body.tab).toBe('latest')
			expect(body.nextCursor).toBeString()
			expect(body.items).toHaveLength(PAGE_SIZE)
			expect(body.items[0]).toMatchObject({ id: newestVideoId })
		})

		it('returns the rest on the second page, the last, with a null nextCursor', async () => {
			const { oldestVideoId } = await fixture.promise
			const first = await getPage()
			const second = await getPage(`?cursor=${first.nextCursor}`)

			expect({ ids: second.items.map((item) => item.id), nextCursor: second.nextCursor }).toEqual({
				ids: [oldestVideoId],
				nextCursor: null,
			})
		})

		it('lists nothing on the hidden tab without hidden channels', async () => {
			const response = await get('?tab=hidden')

			expect(await response.json()).toEqual({
				tab: 'hidden',
				items: [],
				nextCursor: null,
				caughtUp: false,
				subscriptionCount: 1,
				hasHiddenChannels: false,
				importing: null,
			})
		})

		it.each(['popular', 'vods'])('answers 400 INVALID_TAB for the tab %p', async (tab) => {
			const response = await get(`?tab=${tab}`)

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'INVALID_TAB' } })
		})

		it.each(['not a cursor', '!!!', 'YWJj'])(
			'answers 400 INVALID_CURSOR for %p',
			async (cursor) => {
				const response = await get(`?cursor=${encodeURIComponent(cursor)}`)

				expect(response.status).toBe(400)
				expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
			},
		)

		it.each([
			['the live feed', '', encodeSubscriptionCursor('live', keyset)],
			['the hidden tab', '', encodeSubscriptionCursor('hidden', keyset)],
			[
				'the latest tab on the hidden tab',
				'&tab=hidden',
				encodeSubscriptionCursor('latest', keyset),
			],
		])('answers 400 INVALID_CURSOR for a cursor of %s', async (_list, tab, cursor) => {
			const response = await get(`?cursor=${cursor}${tab}`)

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
		})
	})

	describe('with an avatar and a thumbnail to load', () => {
		it('signs both on this instance, with no upstream or /img/ URL', async () => {
			const bobUser = await userRowFactory.transient({ db }).create({ displayName: 'Bob' })

			const bobChannel = await channelFactory.transient({ db }).create({
				avatarUrl: 'https://yt3.ggpht.com/bob=s88-c-k-c0x00ffffff-no-rj',
			})

			await subscriptionFactory
				.transient({ db })
				.create({ userId: bobUser.id, channelId: bobChannel.id })

			const bobVideo = await videoFactory
				.transient({ db })
				.create({ channelId: bobChannel.id, publishedAt: new Date(Date.now() - HOUR) })

			const request = new Request('https://video.example/api/feed/subscriptions')

			const response = await createGetHandler(db)(
				apiContextStub(request, { locals: { user: bobUser } }),
			)

			const text = await response.text()

			const { items } = type({
				items: type({
					id: 'string',
					thumbnailUrl: 'string',
					channel: { avatarUrl: 'string' },
				}).array(),
			}).assert(JSON.parse(text))

			expect(items.map((item) => item.id)).toEqual([bobVideo.id])
			expect(items[0]?.thumbnailUrl).toMatch(
				new RegExp(`^https://video\\.example/vi/${bobVideo.id}/hqdefault\\.jpg\\?`, 'u'),
			)
			expect(items[0]?.channel.avatarUrl).toMatch(/^https:\/\/video\.example\/ggpht\/.*=s176\?/u)
			expect(text).not.toMatch(/ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u)
		})
	})
})
