import { and, eq } from 'drizzle-orm'

import type { Rating } from '#/lib/rating'
import { db as defaultDb } from '#/server/db'
import { systemPlaylistId, videoRatingsTable } from '#/server/db/schema/library'
import type { LibraryDb as Db } from '#/server/db/types'

import { addToPlaylist, removeFromPlaylist } from './library'

/** The user's rating of a video; `0` when never rated. One primary-key probe. */
export function getRating(userId: string, videoId: string, db: Db = defaultDb): Rating {
	const row = db
		.select({ value: videoRatingsTable.value })
		.from(videoRatingsTable)
		.where(and(eq(videoRatingsTable.userId, userId), eq(videoRatingsTable.videoId, videoId)))
		.get()

	return row?.value ?? 0
}

/**
 * Store the user's rating of a video, and keep the built-in Liked playlist at exactly the `1`
 * rows: the video joins it on a like and leaves it on anything else. The video row must exist.
 *
 * The opposite direction (a video added to or removed from the Liked playlist by the library or a
 * Takeout import) is handled by the `liked_videos_*` triggers, so every writer of that playlist
 * stays in sync without calling this.
 */
// oxlint-disable-next-line eslint/max-params
export function rateVideo(
	userId: string,
	videoId: string,
	value: Rating,
	db: Db = defaultDb,
): void {
	db.transaction(
		(tx) => {
			const ratedAt = new Date()

			tx.insert(videoRatingsTable)
				.values({ userId, videoId, value, ratedAt })
				.onConflictDoUpdate({
					target: [videoRatingsTable.userId, videoRatingsTable.videoId],
					set: { value, ratedAt },
				})
				.run()

			const likedId = systemPlaylistId(userId, 'liked')

			if (value === 1) {
				addToPlaylist(likedId, videoId, tx)
			} else {
				removeFromPlaylist(likedId, videoId, tx)
			}
		},
		{ behavior: 'immediate' },
	)
}
