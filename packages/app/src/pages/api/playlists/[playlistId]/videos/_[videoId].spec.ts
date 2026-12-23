// oxlint-disable eslint/max-lines -- The grouped imports pushed this file past the limit.
import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'
import type { APIRoute } from 'astro'
import { asc, eq } from 'drizzle-orm'

import * as feed from '#/features/feed/server/feed'
import { getRating } from '#/features/library/server/ratings'
import { db } from '#/server/db'
import { playlistVideosTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { limitRetryAfter } from '#/server/route-options'
import { toUser, type User } from '#/server/user'
import * as videos from '#/server/video'
import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory, videoInfoFactory } from '#tests/factories/video'
import { answer, errorOf, type Answer } from '#tests/helpers/api'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE, PATCH, PUT } from './[videoId]'

/* The handlers use the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const aliceRow = await userRowFactory
	.transient({ db })
	.create({ id: suffix.slice(0, 16), username: `alice-${suffix}` })

const alice = toUser(aliceRow)

const quietAlice = toUser({
	...aliceRow,
	preferences: { ...aliceRow.preferences, watchHistory: false },
})

const mixesId = `mixes${suffix.slice(0, 11)}`

/* A video id ends in one of 16 characters (`lib/video-query.ts`); `A` is one. */
const unknownId = `z${suffix.slice(0, 9)}A`

const [firstId, secondId, thirdId] = ['a', 'b', 'c'].map(
	(letter) => `${letter}${suffix.slice(0, 9)}A`,
)

interface Call {
	user?: User
	body?: { after?: string | null }
}

/* Exactly the documented entry of a library playlist, picked down to what these specs read: the rank may not ride along. */
const entry = type({ videoId: 'string', thumbnailUrl: 'string', 'rank?': 'never' })

// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as it is.
function send(
	handler: APIRoute,
	[playlistId, videoId]: [playlistId: string, videoId: string],
	{ user = alice, body }: Call = {},
): Promise<Answer> {
	const request = new Request(
		`https://video.example/api/playlists/${playlistId}/videos/${videoId}`,
		{ method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) },
	)

	return answer(
		handler(apiContextStub(request, { params: { playlistId, videoId }, locals: { user } })),
	)
}

function order(playlistId: string): string[] {
	return db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
		.map((row) => row.videoId)
}

describe('PUT, PATCH, DELETE /api/playlists/:playlistId/videos/:videoId', () => {
	describeAuthz([
		{
			method: 'PUT',
			path: '/api/playlists/:playlist/videos/dQw4w9WgXcQ',
			handler: PUT,
			params: { videoId: 'dQw4w9WgXcQ' },
			playlistParam: 'playlistId',
		},
		{
			method: 'PATCH',
			path: '/api/playlists/:playlist/videos/dQw4w9WgXcQ',
			handler: PATCH,
			params: { videoId: 'dQw4w9WgXcQ' },
			playlistParam: 'playlistId',
		},
		{
			method: 'DELETE',
			path: '/api/playlists/:playlist/videos/dQw4w9WgXcQ',
			handler: DELETE,
			params: { videoId: 'dQw4w9WgXcQ' },
			playlistParam: 'playlistId',
		},
	])

	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory
			.transient({ db })
			.create({ id: mixesId, userId: alice.id, title: 'Mixes' })

		for (const id of [firstId, secondId, thirdId]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await videoFactory.transient({ db }).create({ id })
		}
	})

	beforeEach(() => {
		// YouTube is never asked: the videos are stored already.
		spyOn(videos, 'getVideoInfo').mockResolvedValue(videoInfoFactory.build())
		spyOn(feed, 'invalidateRecommendationPool').mockReturnValue()
	})

	afterEach(() => {
		mock.restore()
	})

	describe('PUT', () => {
		it('adds the video at the top and answers 201 with the entry, without its rank', async () => {
			await send(PUT, [mixesId, firstId])

			const { status, headers, text } = await send(PUT, [mixesId, secondId])
			const body = entry.assert(JSON.parse(text))

			expect([status, headers.get('Cache-Control'), order(mixesId), body.videoId]).toEqual([
				201,
				'no-store',
				[secondId, firstId],
				secondId,
			])
			expect(body.thumbnailUrl).toContain(`/vi/${secondId}/hqdefault.jpg?`)
		})

		it('answers 200 for a video that is already in the playlist and leaves it where it is', async () => {
			const { status } = await send(PUT, [mixesId, firstId])

			expect([status, order(mixesId)]).toEqual([200, [secondId, firstId]])
		})

		it.each(['WL', 'LL', 'HL'])('answers 201, then 200 for a repeat, on %s', async (id) => {
			const first = await send(PUT, [id, thirdId])
			const repeat = await send(PUT, [id, thirdId])
			const removed = await send(DELETE, [id, thirdId])

			expect([first.status, repeat.status, removed.status]).toEqual([201, 200, 204])
		})

		it('likes the video through LL and rebuilds the recommendation pool', async () => {
			await send(PUT, ['LL', firstId])

			expect(getRating(alice.id, firstId)).toBe(1)
			expect(feed.invalidateRecommendationPool).toHaveBeenCalledWith(alice.id)
		})

		it('leaves the recommendation pool alone for a playlist other than LL', async () => {
			await send(PUT, ['WL', firstId])

			expect(feed.invalidateRecommendationPool).not.toHaveBeenCalled()
		})

		it('records a watch through HL, and a repeat moves the video back to the top', async () => {
			await send(PUT, ['HL', firstId])
			await send(PUT, ['HL', secondId])
			await send(PUT, ['HL', firstId])

			expect(order(systemPlaylistId(alice.id, 'history'))).toEqual([firstId, secondId])
		})

		it('answers 409 WATCH_HISTORY_OFF on HL while watch history is off', async () => {
			const { status, text } = await send(PUT, ['HL', thirdId], { user: quietAlice })

			expect([status, errorOf(text).error.code]).toEqual([409, 'WATCH_HISTORY_OFF'])
		})

		it('answers 429 on HL once the progress limit is spent, and still takes other playlists', async () => {
			// A user of their own, so the spent bucket stays out of the other specs.
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
			const busyRow = await userRowFactory.transient({ db }).create({ id, username: `busy-${id}` })
			const busy = toUser(busyRow)

			for (const row of systemPlaylists(busy.id)) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
				await playlistFactory.transient({ db }).create(row)
			}

			while (
				limitRetryAfter({ bucket: 'progress', subject: 'user' }, { locals: { user: busy } }) ===
				null
			) {
				// Spend the whole burst.
			}

			const watch = await send(PUT, ['HL', firstId], { user: busy })
			const later = await send(PUT, ['WL', firstId], { user: busy })

			expect([
				watch.status,
				errorOf(watch.text).error.code,
				watch.headers.get('Retry-After') === null,
				later.status,
			]).toEqual([429, 'RATE_LIMITED', false, 201])
		})

		it('answers 400 INVALID_VIDEO_ID for a malformed video id', async () => {
			const { status, text } = await send(PUT, [mixesId, 'nope'])

			expect([status, errorOf(text).error.code]).toEqual([400, 'INVALID_VIDEO_ID'])
		})

		it('answers 404 VIDEO_NOT_FOUND for a video nobody knows', async () => {
			spyOn(videos, 'getVideoInfo').mockRejectedValue(new Error('unavailable'))

			const { status, text } = await send(PUT, [mixesId, unknownId])

			expect([status, errorOf(text).error.code]).toEqual([404, 'VIDEO_NOT_FOUND'])
		})
	})

	describe('PATCH', () => {
		beforeAll(async () => {
			// This runs before the `beforeEach` that keeps the other specs off YouTube.
			spyOn(videos, 'getVideoInfo').mockResolvedValue(videoInfoFactory.build())
			await send(PUT, [mixesId, thirdId])
		})

		it('moves the video to just below `after` and answers 200 with the entry', async () => {
			const { status, text } = await send(PATCH, [mixesId, thirdId], { body: { after: firstId } })

			expect([status, order(mixesId), entry.assert(JSON.parse(text)).videoId]).toEqual([
				200,
				[secondId, firstId, thirdId],
				thirdId,
			])
		})

		it('moves the video to the top for null', async () => {
			await send(PATCH, [mixesId, thirdId], { body: { after: null } })

			expect(order(mixesId)).toEqual([thirdId, secondId, firstId])
		})

		it('answers 400 PLAYLIST_ORDER_FIXED on HL', async () => {
			const { status, text } = await send(PATCH, ['HL', firstId], { body: { after: null } })

			expect([status, errorOf(text).error.code]).toEqual([400, 'PLAYLIST_ORDER_FIXED'])
		})

		it.each([
			['no `after`', {}],
			['an `after` that is not a video id', { after: 'nope' }],
		])('answers 400 INVALID_BODY for a body with %s', async (_, body) => {
			const { status, text } = await send(PATCH, [mixesId, thirdId], { body })

			expect([status, errorOf(text).error.code]).toEqual([400, 'INVALID_BODY'])
		})

		it('answers 404 when `after` is not in the playlist', async () => {
			const { status, text } = await send(PATCH, [mixesId, thirdId], { body: { after: unknownId } })

			expect([status, errorOf(text).error.code]).toEqual([404, 'VIDEO_NOT_IN_PLAYLIST'])
		})
	})

	describe('DELETE', () => {
		it('removes the video and answers 204 without a body, also when it is not there', async () => {
			const first = await send(DELETE, [mixesId, thirdId])
			const again = await send(DELETE, [mixesId, thirdId])

			expect([first.status, first.text, again.status, order(mixesId)]).toEqual([
				204,
				'',
				204,
				[secondId, firstId],
			])
		})

		it('clears the like through LL and rebuilds the recommendation pool', async () => {
			await send(DELETE, ['LL', firstId])

			expect(getRating(alice.id, firstId)).toBe(0)
			expect(feed.invalidateRecommendationPool).toHaveBeenCalledWith(alice.id)
		})

		it('removes a watch from history through HL', async () => {
			await send(DELETE, ['HL', firstId])

			expect(order(systemPlaylistId(alice.id, 'history'))).toEqual([secondId])
		})
	})
})
