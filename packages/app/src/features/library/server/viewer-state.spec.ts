import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { and, eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { playlistVideosTable, systemPlaylistId } from '#/server/db/schema/library'
import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { upsertVideo } from '#/server/library'
import { LIMITS } from '#/server/limits'
import { toUser, type User } from '#/server/user'
import * as videos from '#/server/video'
import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { libraryVideoInfoFactory } from '#tests/factories/video'

import { updateViewerState } from './viewer-state'

/* The command writes the default database, which outlives a run, so every row gets a fresh id. */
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

/** A video row the server knows, 300 seconds long unless `type` says it is live. */
function createVideo(type: 'video' | 'livestream' = 'video'): string {
	const video = libraryVideoInfoFactory.build({
		id: `${freshId(10)}A`,
		channelId: `UC${freshId(22)}`,
		duration: 300,
		type,
	})

	upsertVideo(video, db)

	return video.id
}

function entry(user: User, kind: 'history' | 'liked', videoId: string) {
	const playlistId = systemPlaylistId(user.id, kind)
	const { playlistId: playlist, videoId: video } = playlistVideosTable

	return db
		.select({ progress: playlistVideosTable.progress })
		.from(playlistVideosTable)
		.where(and(eq(playlist, playlistId), eq(video, videoId)))
		.get()
}

describe('updateViewerState', () => {
	let fetchVideo = spyOn(videos, 'getVideoInfo')

	beforeEach(() => {
		/* The rows exist already; YouTube has nothing to add. */
		fetchVideo = spyOn(videos, 'getVideoInfo').mockRejectedValue(new Error('offline'))
	})

	afterEach(() => {
		mock.restore()
	})

	describe('rating', () => {
		it('stores a like and puts the video in the Liked playlist', async () => {
			const user = await createUser()
			const videoId = createVideo()
			const update = await updateViewerState(user, videoId, { rating: 1 })

			expect(update).toEqual({
				status: 'updated',
				viewer: { rating: 1, progress: null, subscribed: false, playlists: ['LL'] },
				skipped: [],
				ratingChanged: true,
			})

			expect(entry(user, 'liked', videoId)).toBeDefined()
		})

		it('takes the video out of the Liked playlist on any other value', async () => {
			const user = await createUser()
			const videoId = createVideo()

			await updateViewerState(user, videoId, { rating: 1 })
			const update = await updateViewerState(user, videoId, { rating: -1 })

			expect(update).toMatchObject({ viewer: { rating: -1 }, ratingChanged: true })
			expect(entry(user, 'liked', videoId)).toBeUndefined()
		})

		it('says the rating did not change when it is set to what it was', async () => {
			const user = await createUser()
			const videoId = createVideo()

			await updateViewerState(user, videoId, { rating: 1 })

			expect(await updateViewerState(user, videoId, { rating: 1 })).toMatchObject({
				ratingChanged: false,
			})
		})

		it('never draws on the progress bucket', async () => {
			const user = await createUser()
			const videoId = createVideo()

			for (let write = 0; write < LIMITS.progress.capacity + 1; write += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- One write after another spends the bucket.
				await updateViewerState(user, videoId, { progress: write })
			}

			const [heartbeat, rating] = [
				await updateViewerState(user, videoId, { progress: 1 }),
				await updateViewerState(user, videoId, { rating: 1 }),
			]

			expect([heartbeat.status, rating.status]).toEqual(['limited', 'updated'])
		})
	})

	describe('played', () => {
		it('records the watch in the history', async () => {
			const user = await createUser()
			const videoId = createVideo()
			const update = await updateViewerState(user, videoId, { played: true })

			expect(update).toMatchObject({ status: 'updated', skipped: [], ratingChanged: false })
			expect(entry(user, 'history', videoId)).toEqual({ progress: null })
		})

		it('fetches the video first, so the history never shows a stub', async () => {
			const user = await createUser()
			const videoId = createVideo()

			await updateViewerState(user, videoId, { played: true })

			expect(fetchVideo).toHaveBeenCalledWith(videoId)
		})
	})

	describe('progress', () => {
		it('saves the resume position without asking YouTube', async () => {
			const user = await createUser()
			const videoId = createVideo()
			const update = await updateViewerState(user, videoId, { progress: 42 })

			expect(update).toMatchObject({ viewer: { progress: 42 }, skipped: [] })
			expect(fetchVideo).not.toHaveBeenCalled()
		})

		it('keeps no position for a live stream, and says so', async () => {
			const user = await createUser()
			const videoId = createVideo('livestream')
			const update = await updateViewerState(user, videoId, { progress: 42 })

			expect(update).toMatchObject({ viewer: { progress: null }, skipped: ['progress'] })
		})
	})

	describe('watched', () => {
		it('marks the video watched: the history row, with the progress at the duration', async () => {
			const user = await createUser()
			const videoId = createVideo()
			const update = await updateViewerState(user, videoId, { watched: true })

			expect(update).toMatchObject({ viewer: { progress: 300 }, skipped: [] })
		})
	})

	describe('several fields', () => {
		it('applies them all in one write', async () => {
			const user = await createUser()
			const videoId = createVideo()

			const update = await updateViewerState(user, videoId, {
				rating: 1,
				played: true,
				progress: 7,
			})

			expect(update).toMatchObject({
				viewer: { rating: 1, progress: 7 },
				skipped: [],
				ratingChanged: true,
			})

			expect([entry(user, 'liked', videoId), entry(user, 'history', videoId)]).toEqual([
				{ progress: null },
				{ progress: 7 },
			])
		})

		it('lets watched win over a progress sent with it', async () => {
			const user = await createUser()
			const videoId = createVideo()
			const update = await updateViewerState(user, videoId, { progress: 7, watched: true })

			expect(update).toMatchObject({ viewer: { progress: 300 }, skipped: [] })
		})

		it('writes nothing when the history fields are over the limit', async () => {
			const user = await createUser()
			const videoId = createVideo()

			for (let write = 0; write < LIMITS.progress.capacity; write += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- One write after another spends the bucket.
				await updateViewerState(user, videoId, { progress: write })
			}

			const update = await updateViewerState(user, videoId, { rating: 1, progress: 1 })

			expect(update).toMatchObject({ status: 'limited' })
			expect(entry(user, 'liked', videoId)).toBeUndefined()
		})
	})

	describe('with watch history off', () => {
		it('skips every history field and still stores the rating', async () => {
			const user = await createUser({ watchHistory: false })
			const videoId = createVideo()

			const update = await updateViewerState(user, videoId, {
				rating: 1,
				played: true,
				progress: 7,
				watched: true,
			})

			expect(update).toMatchObject({
				viewer: { rating: 1, progress: null },
				skipped: ['played', 'progress', 'watched'],
			})

			expect(entry(user, 'history', videoId)).toBeUndefined()
		})
	})

	describe('with saved positions off', () => {
		it('records the watch and skips the position', async () => {
			const user = await createUser({ savePlayerPosition: false })
			const videoId = createVideo()
			const update = await updateViewerState(user, videoId, { played: true, progress: 7 })

			expect(update).toMatchObject({ viewer: { progress: null }, skipped: ['progress'] })
			expect(entry(user, 'history', videoId)).toEqual({ progress: null })
		})

		it('marks a video watched without a position', async () => {
			const user = await createUser({ savePlayerPosition: false })
			const videoId = createVideo()
			const update = await updateViewerState(user, videoId, { watched: true })

			expect(update).toMatchObject({ skipped: [] })
			expect(entry(user, 'history', videoId)).toEqual({ progress: null })
		})
	})

	describe('for a video the server does not know', () => {
		it('writes nothing', async () => {
			const user = await createUser()
			const update = await updateViewerState(user, `${freshId(10)}A`, { rating: 1, watched: true })

			expect(update).toEqual({ status: 'unknown-video' })
		})
	})
})
