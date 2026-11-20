import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as feed from '#/features/feed/server/feed'
import { addToPlaylist } from '#/features/library/server/library'
import type { WatchPatchResult } from '#/features/player/api'
import { db } from '#/server/db'
import { systemPlaylistId } from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { upsertVideo } from '#/server/library'
import { LIMITS } from '#/server/limits'
import { toUser, type User } from '#/server/user'
import * as videos from '#/server/video'
import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { libraryVideoInfoFactory } from '#tests/factories/video'
import { describeAuthz } from '#tests/helpers/authz'

import { PATCH } from './[id]'
import { send } from './_spec-helpers'

/* The route writes the default database, which outlives a run, so every row gets a fresh id. */
function freshId(length: number): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, length)
}

async function createUser(preferences: Partial<User['preferences']> = {}): Promise<User> {
	const id = freshId(16)

	const row = await userRowFactory.transient({ db }).create({
		id,
		username: `viewer-${id}`,
		preferences: { ...DEFAULT_PREFERENCES, ...preferences },
	})

	await playlistFactory.transient({ db, systemUserId: id }).createList(3, { userId: id })

	return toUser(row)
}

function createVideo(): string {
	const video = libraryVideoInfoFactory.build({
		id: `${freshId(10)}A`,
		channelId: `UC${freshId(22)}`,
		duration: 300,
	})

	upsertVideo(video, db)

	return video.id
}

/** A body as a client might send it, valid or not. */
interface PatchBody {
	rating?: number
	played?: boolean
	progress?: number
	watched?: boolean | string
}

// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as is.
function patch(user: User | null, videoId: string, body: PatchBody | 'not JSON') {
	return send<WatchPatchResult>(PATCH, {
		videoId,
		address: '10.8.0.1',
		user,
		method: 'PATCH',
		body: body === 'not JSON' ? 'rating=1' : JSON.stringify(body),
	})
}

describe('PATCH /api/watch/:id', () => {
	let invalidate = spyOn(feed, 'invalidateRecommendationPool')

	beforeEach(() => {
		invalidate = spyOn(feed, 'invalidateRecommendationPool').mockReturnValue()
		/* The rows exist already; YouTube has nothing to add. */
		spyOn(videos, 'getVideoInfo').mockRejectedValue(new Error('offline'))
	})

	afterEach(() => {
		mock.restore()
	})

	describeAuthz([
		{ method: 'PATCH', path: '/api/watch/bad', handler: PATCH, params: { id: 'bad' } },
	])

	it('answers the viewer state after the write, uncached', async () => {
		const user = await createUser()
		const videoId = createVideo()

		addToPlaylist(systemPlaylistId(user.id, 'watch_later'), videoId)

		const { response, body } = await patch(user, videoId, { rating: 1, played: true, progress: 12 })

		expect(response.status).toBe(200)
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect({
			...body,
			viewer: { ...body.viewer, playlists: body.viewer?.playlists.toSorted() },
		}).toEqual({
			viewer: { rating: 1, progress: 12, subscribed: false, playlists: ['HL', 'LL', 'WL'] },
			skipped: [],
		})
	})

	it('names the fields a preference kept from being written', async () => {
		const user = await createUser({ watchHistory: false })
		const { body } = await patch(user, createVideo(), { played: true, progress: 5, watched: true })

		expect(body).toMatchObject({
			viewer: { progress: null, playlists: [] },
			skipped: ['played', 'progress', 'watched'],
		})
	})

	it('rebuilds the recommendation pool only when the rating changed', async () => {
		const user = await createUser()
		const videoId = createVideo()

		await patch(user, videoId, { rating: 1 })
		await patch(user, videoId, { rating: 1 })
		await patch(user, videoId, { progress: 3 })

		expect(invalidate.mock.calls).toEqual([[user.id]])
	})

	it('answers 404 for a video the server does not know', async () => {
		const user = await createUser()
		const { response, body } = await patch(user, `${freshId(10)}A`, { watched: true })

		expect({ status: response.status, body }).toMatchObject({
			status: 404,
			body: { error: { code: 'VIDEO_NOT_FOUND' } },
		})
	})

	it('answers 429 with Retry-After once the history fields outrun the limit, and still takes a rating', async () => {
		const user = await createUser()
		const videoId = createVideo()

		for (let write = 0; write < LIMITS.progress.capacity; write += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- One write after another spends the bucket.
			await patch(user, videoId, { progress: write })
		}

		const limited = await patch(user, videoId, { progress: 1 })
		const rating = await patch(user, videoId, { rating: -1 })

		expect({
			status: limited.response.status,
			retryAfter: limited.response.headers.has('Retry-After'),
			code: limited.body.error?.code,
			rating: rating.body,
		}).toMatchObject({
			status: 429,
			retryAfter: true,
			code: 'RATE_LIMITED',
			rating: { viewer: { rating: -1 } },
		})
	})

	it.each([
		{ name: 'an invalid id', videoId: 'bad', body: { rating: 1 }, code: 'INVALID_VIDEO_ID' },
		{ name: 'a rating out of range', body: { rating: 2 }, code: 'INVALID_BODY' },
		{ name: 'played: false', body: { played: false }, code: 'INVALID_BODY' },
		{ name: 'a negative position', body: { progress: -1 }, code: 'INVALID_BODY' },
		{ name: 'watched as a string', body: { watched: 'yes' }, code: 'INVALID_BODY' },
		{ name: 'a body that is not JSON', body: 'not JSON' as const, code: 'INVALID_JSON' },
	])('answers 400 for $name', async ({ videoId, body, code }) => {
		const user = await createUser()
		const { response, body: answer } = await patch(user, videoId ?? createVideo(), body)

		expect({ status: response.status, code: answer.error?.code }).toEqual({ status: 400, code })
	})
})
