import { eq } from 'drizzle-orm'

import type { Rating } from '#/lib/rating'
import { db } from '#/server/db'
import { videosTable } from '#/server/db/schema/youtube'
import { getVideoState } from '#/server/library'
import { checkLimits, LIMITS } from '#/server/limits'
import type { User } from '#/server/user'
import { getVideoInfo } from '#/server/video'

import { markWatched, playlistsContaining, recordWatch, saveProgress } from './library'
import { getRating, rateVideo } from './ratings'

/** What a viewer may change about a video in one write. Every field is optional. */
export interface ViewerStatePatch {
	/** Like `1`, dislike `-1`, none `0`. A like also puts the video in the Liked playlist. */
	rating?: Rating
	/** Records the watch and moves the video to the top of the history. */
	played?: true
	/** The resume position in seconds. */
	progress?: number
	/** Marks the video watched: the history row, with the progress at the duration. */
	watched?: true
}

type Field = keyof ViewerStatePatch

export type ViewerStateUpdate =
	| {
			status: 'updated'
			/** The viewer's state after the write, as the watch document's `viewer` part carries it. */
			viewer: { rating: Rating; progress: number | null; subscribed: boolean; playlists: string[] }
			/** The fields that were not written: watch history or saved positions are off, or the video is live (no position). */
			skipped: Field[]
			/** The rating is not what it was: the caller rebuilds what ratings feed (the recommendation pool). */
			ratingChanged: boolean
	  }
	/** The `progress` bucket is empty; nothing was written. */
	| { status: 'limited'; retryAfter: number }
	/** The server has no row for the video and YouTube gave none; nothing was written. */
	| { status: 'unknown-video' }

/** The fields that write the history playlist. They share the `progress` bucket; a rating does not. */
const HISTORY_FIELDS = ['played', 'progress', 'watched'] as const

/** The channel of a video the server has a row for (`''` when the row names none), or null without a row. */
function channelOf(videoId: string, database: Pick<typeof db, 'select'> = db): string | null {
	const row = database
		.select({ channelId: videosTable.channelId })
		.from(videosTable)
		.where(eq(videosTable.id, videoId))
		.get()

	return row === undefined ? null : (row.channelId ?? '')
}

/**
 * Applies the fields in one transaction. `watched` goes last, so it wins over a `progress` sent with
 * it. The video row is checked in the same transaction, so the engine's cache-prune (another
 * process) can't delete it between the check and the writes; null without a row, nothing written.
 */
function apply(
	user: User,
	videoId: string,
	patch: ViewerStatePatch,
): { skipped: Field[]; channelId: string } | null {
	/* `recordWatch` doesn't say whether it wrote: it writes exactly when watch history is on. */
	const skipped: Field[] = patch.played === true && !user.preferences.watchHistory ? ['played'] : []

	return db.transaction(
		(tx) => {
			const channelId = channelOf(videoId, tx)

			if (channelId === null) {
				return null
			}

			if (patch.rating !== undefined) {
				rateVideo(user.id, videoId, patch.rating, tx)
			}

			if (patch.played === true) {
				recordWatch(user, videoId, tx)
			}

			if (patch.progress !== undefined && !saveProgress(user, videoId, patch.progress, tx)) {
				skipped.push('progress')
			}

			if (patch.watched === true && !markWatched(user, videoId, tx)) {
				skipped.push('watched')
			}

			return { skipped, channelId }
		},
		{ behavior: 'immediate' },
	)
}

/**
 * Writes a viewer's state for a video: the rating, the watch, the resume position, "watched".
 * `PATCH /api/watch/<id>` is its route ("Watch" in the API reference).
 *
 * - The history fields take one token of the `progress` bucket, so a rating, which takes none,
 *   never waits behind the player's heartbeats.
 * - The video row comes first: a rating, a watch or "watched" fetches the video when the server
 *   has none, so the Liked and History pages never show a stub. A position alone never asks
 *   YouTube: the watch that precedes it did.
 * - All fields apply in one transaction, through the library's own writers, so a playlist write
 *   and the matching field here cannot drift.
 */
export async function updateViewerState(
	user: User,
	videoId: string,
	patch: ViewerStatePatch,
): Promise<ViewerStateUpdate> {
	if (HISTORY_FIELDS.some((field) => patch[field] !== undefined)) {
		const retryAfter = checkLimits([`user:${user.id}:progress`, LIMITS.progress, `user:${user.id}`])

		if (retryAfter !== null) {
			return { status: 'limited', retryAfter }
		}
	}

	if (patch.rating !== undefined || patch.played === true || patch.watched === true) {
		/* Best effort: a video the server already has can be written while YouTube is down. */
		await getVideoInfo(videoId).catch(() => null)
	}

	const previous = patch.rating === undefined ? undefined : getRating(user.id, videoId)
	const applied = apply(user, videoId, patch)

	if (applied === null) {
		return { status: 'unknown-video' }
	}

	const { skipped, channelId } = applied
	const { rating, progress, subscribed } = getVideoState(user, videoId, channelId)

	return {
		status: 'updated',
		viewer: { rating, progress, subscribed, playlists: playlistsContaining(user.id, videoId) },
		skipped,
		ratingChanged: previous !== patch.rating,
	}
}
