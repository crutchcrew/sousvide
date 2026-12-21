import { invariant } from '@crutchcrew/invariant'
import { and, eq, inArray } from 'drizzle-orm'

import { db } from '#/server/db'
import {
	PLAYLIST_KINDS,
	playlistsTable,
	systemPlaylistTitle,
	videoRatingsTable,
} from '#/server/db/schema/library'

import type { ParsedPlaylist, ParsedPlaylistVideo } from './takeout'

// A like fires a trigger that would overwrite even a local dislike or an explicit unrating.
// TubeHaus has no rating dates, so existing choices win in both directions.
export function unrated(userId: string, videos: ParsedPlaylistVideo[]): ParsedPlaylistVideo[] {
	const videoIds = videos.map((video) => video.videoId)

	const rated = db
		.select({ id: videoRatingsTable.videoId })
		.from(videoRatingsTable)
		.where(and(eq(videoRatingsTable.userId, userId), inArray(videoRatingsTable.videoId, videoIds)))
		.all()

	const ids = new Set(rated.map((row) => row.id))

	return videos.filter((video) => !ids.has(video.videoId))
}

/** The source last first; a video listed twice at one time keeps its first place (NewPipe). */
export function lastFirst(videos: ParsedPlaylist['videos']): ParsedPlaylist['videos'] {
	const reversed = videos.toReversed()
	const last = new Map(reversed.map((v, i) => [`${v.videoId}@${v.addedAt}`, i] as const))

	return reversed.filter((v, i) => last.get(`${v.videoId}@${v.addedAt}`) === i)
}

/**
 * The user's own playlist with this title, created if missing. Built-in playlists own their titles,
 * so an imported playlist named like one gets a suffix.
 */
export function userPlaylistId(userId: string, title: string, privateOnly: boolean): string {
	let playlistTitle = title

	if (PLAYLIST_KINDS.some((kind) => systemPlaylistTitle(kind) === title)) {
		playlistTitle = `${title} (imported)`
	}

	// A private backup must never add videos to a shared playlist with the same title.
	for (;;) {
		db.insert(playlistsTable).values({ userId, title: playlistTitle }).onConflictDoNothing().run()

		const playlist = db
			.select({ id: playlistsTable.id, privacy: playlistsTable.privacy })
			.from(playlistsTable)
			.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, playlistTitle)))
			.get()

		invariant(playlist, 'The imported playlist exists after its insert')

		if (!privateOnly || playlist.privacy === 'private') {
			return playlist.id
		}

		playlistTitle += ' (imported)'
	}
}

/**
 * Counts added videos from the trigger-maintained count: an upsert's `changes` also counts the
 * existing rows it updates, so it can't tell how many rows an insert added.
 */
export function videoCount(playlistId: string): number {
	return (
		db
			.select({ videoCount: playlistsTable.videoCount })
			.from(playlistsTable)
			.where(eq(playlistsTable.id, playlistId))
			.get()?.videoCount ?? 0
	)
}
