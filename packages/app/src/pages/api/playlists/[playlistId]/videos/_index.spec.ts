import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import type { APIRoute } from 'astro'
import { eq } from 'drizzle-orm'

import * as feed from '#/features/feed/server/feed'
import { db } from '#/server/db'
import {
	playlistVideosTable,
	systemPlaylistId,
	systemPlaylists,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { toUser } from '#/server/user'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { answer, type Answer } from '#tests/helpers/api'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE } from './index'

/* The handlers use the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const aliceRow = await userRowFactory
	.transient({ db })
	.create({ id: suffix.slice(0, 16), username: `alice-${suffix}` })

const alice = toUser(aliceRow)

const VIDEO_IDS = [`a${suffix.slice(0, 9)}A`, `b${suffix.slice(0, 9)}A`]

const clearPlaylist: APIRoute = DELETE

// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as it is.
function clear(playlistId: string): Promise<Answer> {
	const request = new Request(`https://video.example/api/playlists/${playlistId}/videos`, {
		method: 'DELETE',
	})

	return answer(
		clearPlaylist(apiContextStub(request, { params: { playlistId }, locals: { user: alice } })),
	)
}

function count(playlistId: string): number {
	return db
		.select()
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.all().length
}

describe('DELETE /api/playlists/:playlistId/videos', () => {
	describeAuthz([
		{
			method: 'DELETE',
			path: '/api/playlists/:playlist/videos',
			handler: DELETE,
			playlistParam: 'playlistId',
		},
	])

	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await playlistFactory.transient({ db }).create(row)
		}

		for (const id of VIDEO_IDS) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Two rows.
			await videoFactory.transient({ db }).create({ id })

			for (const kind of ['history', 'liked', 'watch_later'] as const) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await playlistVideoFactory
					.transient({ db })
					.create({ playlistId: systemPlaylistId(alice.id, kind), videoId: id })
			}
		}
	})

	beforeEach(() => {
		spyOn(feed, 'invalidateRecommendationPool').mockReturnValue()
	})

	afterEach(() => {
		mock.restore()
	})

	it('clears the watch history through HL and answers 204 without a body', async () => {
		const { status, text, headers } = await clear('HL')

		expect([
			status,
			text,
			headers.get('Cache-Control'),
			count(systemPlaylistId(alice.id, 'history')),
			count(systemPlaylistId(alice.id, 'watch_later')),
		]).toEqual([204, '', 'no-store', 0, 2])
	})

	it('is not an error on a playlist that is already empty', async () => {
		const { status } = await clear('HL')

		expect(status).toBe(204)
	})

	it('leaves the recommendation pool alone for a playlist other than LL', async () => {
		await clear('WL')

		expect(feed.invalidateRecommendationPool).not.toHaveBeenCalled()
	})

	it('clears every like through LL and rebuilds the recommendation pool', async () => {
		await clear('LL')

		const ratings = db
			.select({ value: videoRatingsTable.value })
			.from(videoRatingsTable)
			.where(eq(videoRatingsTable.userId, alice.id))
			.all()

		expect(ratings).toEqual([{ value: 0 }, { value: 0 }])
		expect(feed.invalidateRecommendationPool).toHaveBeenCalledWith(alice.id)
	})
})
