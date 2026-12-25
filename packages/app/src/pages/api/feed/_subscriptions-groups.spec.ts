import { beforeAll, describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { createSubscriptionGroup } from '#/features/feed/server/subscription-groups'
import { hiddenChannelsTable, hiddenVideosTable } from '#/server/db/schema/feed'
import {
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	systemPlaylists,
} from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { videosTable } from '#/server/db/schema/youtube'
import type { User } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler } from './subscriptions'

const { db } = createTestDb()

const VIDEOS_PER_CHANNEL = 90

const pageDocument = type({
	items: type({ id: 'string' }).array(),
	nextCursor: 'string | null',
	caughtUp: 'boolean',
})

async function get(user: User, query: Record<string, string>): Promise<Response> {
	const request = new Request(
		`http://localhost/api/feed/subscriptions?${new URLSearchParams(query)}`,
	)

	return createGetHandler(db)(apiContextStub(request, { locals: { user } }))
}

async function page(user: User, query: Record<string, string>) {
	const response = await get(user, query)

	return pageDocument.assert(await response.json())
}

/** The ids of every page in order, following the cursors. */
async function walk(user: User, query: Record<string, string>) {
	const pages: string[][] = []
	let cursor: string | null = null

	do {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Each page needs the cursor of the one before.
		const { items, nextCursor }: typeof pageDocument.infer = await page(
			user,
			cursor === null ? query : { ...query, cursor },
		)

		pages.push(items.map(({ id }) => id))
		cursor = nextCursor
	} while (cursor !== null)

	return { pages: pages.length, ids: pages.flat() }
}

/*
 * Alice's channels: `solo` only in News, `shared` in News and Food, `quiet` in News and hidden,
 * `loose` in no group. In each, every third video is watched and every fifth hidden. Two channels
 * at a time publish at the same moment, so page breaks fall between equal dates too.
 */
describe('GET /api/feed/subscriptions?group=', () => {
	const channels = { solo: '', shared: '', quiet: '', loose: '' }

	const videos: { id: string; channelId: string; at: number; watched: boolean; hidden: boolean }[] =
		[]

	let alice: User
	let bob: User
	let news = ''
	let food = ''
	let bobsNews = ''

	function expected(channelIds: string[], { hideWatched }: { hideWatched: boolean }): string[] {
		return videos
			.filter(
				(video) =>
					channelIds.includes(video.channelId) && !video.hidden && !(hideWatched && video.watched),
			)
			.toSorted((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
			.map(({ id }) => id)
	}

	beforeAll(async () => {
		alice = await userRowFactory.transient({ db }).create()
		bob = await userRowFactory.transient({ db }).create()
		db.insert(playlistsTable).values(systemPlaylists(alice.id)).run()

		const rows = await channelFactory.transient({ db }).createList(4, { refreshedAt: new Date() })

		channels.solo = rows[0].id
		channels.shared = rows[1].id
		channels.quiet = rows[2].id
		channels.loose = rows[3].id

		db.insert(subscriptionsTable)
			.values(
				[alice, bob].flatMap(({ id: userId }) =>
					rows.map(({ id: channelId }) => ({ userId, channelId })),
				),
			)
			.run()
		db.insert(hiddenChannelsTable).values({ userId: alice.id, channelId: channels.quiet }).run()

		const now = Date.now()

		const stored = rows.flatMap(({ id: channelId }, channel) =>
			Array.from({ length: VIDEOS_PER_CHANNEL }, (_, index) => ({
				row: videoFactory.build({
					channelId,
					type: 'video',
					duration: 100,
					publishedAt: new Date(now - (index * 2 + Math.floor(channel / 2) + 1) * 60_000),
				}),
				watched: index % 3 === 0,
				hidden: index % 5 === 0,
			})),
		)

		db.insert(videosTable)
			.values(stored.map(({ row }) => row))
			.run()

		for (const { row, watched, hidden } of stored) {
			videos.push({
				id: row.id,
				channelId: row.channelId ?? '',
				at: row.publishedAt?.getTime() ?? 0,
				watched,
				hidden,
			})
		}

		db.insert(playlistVideosTable)
			.values(
				videos.flatMap(({ id, watched }) =>
					watched
						? [
								playlistVideoFactory.build({
									playlistId: systemPlaylistId(alice.id, 'history'),
									videoId: id,
									progress: 100,
								}),
							]
						: [],
				),
			)
			.run()
		db.insert(hiddenVideosTable)
			.values(
				videos.flatMap(({ id, hidden }) => (hidden ? [{ userId: alice.id, videoId: id }] : [])),
			)
			.run()

		const { solo, shared, quiet } = channels

		news = createSubscriptionGroup(
			alice.id,
			{ name: 'News', channelIds: [solo, shared, quiet] },
			db,
		).id
		food = createSubscriptionGroup(alice.id, { name: 'Food', channelIds: [shared] }, db).id
		bobsNews = createSubscriptionGroup(bob.id, { name: 'News', channelIds: [solo] }, db).id
	})

	it.each([true, false])(
		'pages through every matching video once, with Hide watched %p',
		async (hideWatched) => {
			const viewer = { ...alice, preferences: { ...DEFAULT_PREFERENCES, hideWatched } }
			const { solo, shared, quiet, loose } = channels

			const results = {
				all: await walk(viewer, {}),
				news: await walk(viewer, { group: news }),
				food: await walk(viewer, { group: food }),
				ungrouped: await walk(viewer, { group: 'ungrouped' }),
				hidden: await walk(viewer, { group: news, tab: 'hidden' }),
				hiddenUngrouped: await walk(viewer, { group: 'ungrouped', tab: 'hidden' }),
			}

			expect({
				all: results.all.ids,
				news: results.news.ids,
				food: results.food.ids,
				ungrouped: results.ungrouped.ids,
				hidden: results.hidden.ids,
				hiddenUngrouped: results.hiddenUngrouped.ids,
			}).toEqual({
				all: expected([solo, shared, loose], { hideWatched }),
				news: expected([solo, shared], { hideWatched }),
				food: expected([shared], { hideWatched }),
				ungrouped: expected([loose], { hideWatched }),
				hidden: expected([quiet], { hideWatched }),
				hiddenUngrouped: [],
			})
			expect(results.news.pages).toBeGreaterThan(1)
		},
	)

	it('refuses a cursor on any other group, on All and on the other tab', async () => {
		const { nextCursor } = await page(alice, { group: news })
		const all = await page(alice, {})

		const attempts = await Promise.all([
			get(alice, { cursor: nextCursor ?? '' }),
			get(alice, { cursor: nextCursor ?? '', group: food }),
			get(alice, { cursor: nextCursor ?? '', group: 'ungrouped' }),
			get(alice, { cursor: nextCursor ?? '', group: news, tab: 'hidden' }),
			get(alice, { cursor: all.nextCursor ?? '', group: news }),
		])

		expect(nextCursor).toBeString()
		expect(attempts.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400])
		expect(await attempts[0].json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } })
	})

	it("answers the same 404 for another account's group and for none", async () => {
		const [others, missing] = await Promise.all([
			get(alice, { group: bobsNews }),
			get(alice, { group: 'nope' }),
		])

		const body: unknown = await others.json()

		expect([others.status, missing.status]).toEqual([404, 404])
		expect(body).toMatchObject({ error: { code: 'GROUP_NOT_FOUND' } })
		expect(await missing.json()).toEqual(body)
	})

	it('says a group is caught up when Hide watched emptied it, and an empty group is not', async () => {
		const carol = await userRowFactory
			.transient({ db })
			.create({ preferences: { ...DEFAULT_PREFERENCES, hideWatched: true } })

		const [seen, unseen] = await channelFactory.transient({ db }).createList(2)

		db.insert(playlistsTable).values(systemPlaylists(carol.id)).run()
		db.insert(subscriptionsTable)
			.values([seen, unseen].map(({ id: channelId }) => ({ userId: carol.id, channelId })))
			.run()

		const [watched] = await Promise.all(
			[seen, unseen].map(async ({ id: channelId }) => {
				const video = await videoFactory
					.transient({ db })
					.create({ channelId, type: 'video', duration: 100, publishedAt: new Date() })

				return video
			}),
		)

		await playlistVideoFactory.transient({ db }).create({
			playlistId: systemPlaylistId(carol.id, 'history'),
			videoId: watched.id,
			progress: 100,
		})

		const full = createSubscriptionGroup(carol.id, { name: 'Seen', channelIds: [seen.id] }, db)
		const empty = createSubscriptionGroup(carol.id, { name: 'Empty' }, db)

		expect(await page(carol, { group: full.id })).toMatchObject({ items: [], caughtUp: true })
		expect(await page(carol, { group: empty.id })).toMatchObject({ items: [], caughtUp: false })
	})
})
