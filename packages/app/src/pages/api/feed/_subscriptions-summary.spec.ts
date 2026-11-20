import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'

import { hiddenChannelsTable } from '#/server/db/schema/feed'
import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import * as importWarming from '#/server/import-warming'
import type { User } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { apiContextStub } from '#tests/setup/astro'
import { createTestDb } from '#tests/setup/db'

import { createGetHandler } from './subscriptions'

const { db } = createTestDb()

const HOUR = 60 * 60 * 1000

const summaryDocument = type({
	tab: 'string',
	items: type({ id: 'string' }).array(),
	nextCursor: 'string | null',
	caughtUp: 'boolean',
	subscriptionCount: 'number',
	hasHiddenChannels: 'boolean',
	importing: type({ phase: 'string', 'done?': 'number', 'total?': 'number' }).or('null'),
})

async function summary(user: User, query = ''): Promise<typeof summaryDocument.infer> {
	const request = new Request(`https://video.example/api/feed/subscriptions${query}`)
	const handler = createGetHandler(db)
	const response = await handler(apiContextStub(request, { locals: { user } }))

	return summaryDocument.assert(await response.json())
}

describe('GET /api/feed/subscriptions summary', () => {
	describe('with Hide watched on and every recent video watched', () => {
		it('reports the empty latest tab as caught up, and not once the filter is off', async () => {
			const erinUser = await userRowFactory
				.transient({ db })
				.create({ preferences: { ...DEFAULT_PREFERENCES, hideWatched: true } })

			db.insert(playlistsTable).values(systemPlaylists(erinUser.id)).run()
			const erinChannel = await channelFactory.transient({ db }).create({ refreshedAt: new Date() })

			await subscriptionFactory
				.transient({ db })
				.create({ userId: erinUser.id, channelId: erinChannel.id })

			const watched = await videoFactory.transient({ db }).create({
				channelId: erinChannel.id,
				publishedAt: new Date(Date.now() - HOUR),
				duration: 100,
			})

			await playlistVideoFactory.transient({ db }).create({
				playlistId: systemPlaylistId(erinUser.id, 'history'),
				videoId: watched.id,
				progress: 100,
			})

			const filtered = await summary(erinUser)

			const unfilteredUser = {
				...erinUser,
				preferences: { ...erinUser.preferences, hideWatched: false },
			}

			const unfiltered = await summary(unfilteredUser)

			expect(filtered).toMatchObject({ items: [], caughtUp: true })
			expect(unfiltered.caughtUp).toBe(false)
			expect(unfiltered.items.map((item) => item.id)).toEqual([watched.id])
		})
	})

	describe('with a hidden channel', () => {
		it('counts the subscriptions and reports the hidden channel on the hidden tab', async () => {
			const frankUser = await userRowFactory.transient({ db }).create({ displayName: 'Frank' })

			const quietChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date() })

			const noisyChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date() })

			await Promise.all(
				[quietChannel, noisyChannel].map(async (channel) => {
					const subscription = await subscriptionFactory
						.transient({ db })
						.create({ userId: frankUser.id, channelId: channel.id })

					return subscription
				}),
			)

			db.insert(hiddenChannelsTable)
				.values({ userId: frankUser.id, channelId: noisyChannel.id })
				.run()

			const noisy = await videoFactory.transient({ db }).create({
				channelId: noisyChannel.id,
				publishedAt: new Date(Date.now() - HOUR),
			})

			const body = await summary(frankUser, '?tab=hidden')

			expect(body).toMatchObject({ subscriptionCount: 2, hasHiddenChannels: true })
			expect(body.items.map((item) => item.id)).toEqual([noisy.id])
		})
	})

	describe('while an import warms the feed', () => {
		afterEach(() => {
			mock.restore()
		})

		it('answers with the progress and no feed work', async () => {
			const graceUser = await userRowFactory.transient({ db }).create({ displayName: 'Grace' })

			const graceChannel = await channelFactory
				.transient({ db })
				.create({ refreshedAt: new Date() })

			await subscriptionFactory
				.transient({ db })
				.create({ userId: graceUser.id, channelId: graceChannel.id })

			await videoFactory.transient({ db }).create({
				channelId: graceChannel.id,
				publishedAt: new Date(Date.now() - HOUR),
			})

			spyOn(importWarming, 'warmingProgress').mockReturnValue({
				phase: 'channels',
				done: 1,
				total: 4,
			})

			const body = await summary(graceUser)

			expect(body).toEqual({
				tab: 'latest',
				items: [],
				nextCursor: null,
				caughtUp: false,
				subscriptionCount: 1,
				hasHiddenChannels: false,
				importing: { phase: 'channels', done: 1, total: 4 },
			})
		})
	})
})
