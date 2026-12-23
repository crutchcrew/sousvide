import { invariant } from '@crutchcrew/invariant'
import { and, eq, inArray, ne } from 'drizzle-orm'

import { db } from '#/server/db'
import {
	PLAYLIST_KINDS,
	PLAYLIST_PRIVACY,
	playlistsTable,
	systemPlaylistTitle,
	videoRatingsTable,
} from '#/server/db/schema/library'

import type { ParsedPlaylist, ParsedPlaylistVideo } from './takeout'

export interface ImportedVideo extends ParsedPlaylistVideo {
	/** When a liked video was last rated: liking it again leaves `addedAt` as it was. */
	ratedAt?: number
}

/** A playlist to import. Only a sousvide backup has more than a list; it applies to a playlist the import makes. */
export interface ImportedPlaylist extends ParsedPlaylist {
	videos: ImportedVideo[]
	description?: string
	privacy?: (typeof PLAYLIST_PRIVACY)[number]
	createdAt?: number
	updatedAt?: number
}

/** Which app's backup an import restores; null for an export that isn't one. */
export type Backup = 'TubeHaus' | 'sousvide' | null

export function backupOf(format: string): Backup {
	return format === 'TubeHaus' || format === 'sousvide' ? format : null
}

/**
 * The videos a backup may still like. A like fires a trigger that would overwrite even a local dislike
 * or an explicit unrating. TubeHaus has no rating dates, so existing choices win in both directions.
 * The user's own backup brings back a rating that was removed since, as it does a removed video.
 */
export function unrated(userId: string, videos: ImportedVideo[], backup: Backup): ImportedVideo[] {
	const videoIds = videos.map((video) => video.videoId)

	const rated = db
		.select({ id: videoRatingsTable.videoId })
		.from(videoRatingsTable)
		.where(
			and(
				eq(videoRatingsTable.userId, userId),
				inArray(videoRatingsTable.videoId, videoIds),
				backup === 'sousvide' ? ne(videoRatingsTable.value, 0) : undefined,
			),
		)
		.all()

	const ids = new Set(rated.map((row) => row.id))

	return videos.filter((video) => !ids.has(video.videoId))
}

/** Dates the ratings of newly liked videos: the trigger that wrote them only knows `addedAt`. */
export function dateLikes(userId: string, videos: ImportedVideo[]): void {
	for (const { videoId, ratedAt } of videos) {
		if (ratedAt !== undefined) {
			db.update(videoRatingsTable)
				.set({ ratedAt: new Date(ratedAt) })
				.where(and(eq(videoRatingsTable.userId, userId), eq(videoRatingsTable.videoId, videoId)))
				.run()
		}
	}
}

/** The source last first; a video listed twice at one time keeps its first place (NewPipe). */
export function lastFirst(videos: ImportedVideo[]): ImportedVideo[] {
	const reversed = videos.toReversed()
	const last = new Map(reversed.map((v, i) => [`${v.videoId}@${v.addedAt}`, i] as const))

	return reversed.filter((v, i) => last.get(`${v.videoId}@${v.addedAt}`) === i)
}

/** Whether `a` is shared with more people than `b`; the schema lists the most open first. */
function moreOpen(a: ImportedPlaylist['privacy'], b: ImportedPlaylist['privacy']): boolean {
	return PLAYLIST_PRIVACY.indexOf(a ?? 'private') < PLAYLIST_PRIVACY.indexOf(b ?? 'private')
}

interface UserPlaylist {
	id: string
	/** Whether this import made it. */
	created: boolean
}

/**
 * The user's own playlist with this title, created if missing. Built-in playlists own their titles,
 * so an imported playlist named like one gets a suffix.
 */
export function userPlaylist(
	userId: string,
	{ title, description, privacy: savedPrivacy, createdAt }: ImportedPlaylist,
	backup: Backup,
): UserPlaylist {
	// Only our own backup says how widely the user shared a playlist; anything else counts as private.
	const privacy = backup === 'sousvide' ? savedPrivacy : 'private'
	let playlistTitle = title

	if (PLAYLIST_KINDS.some((kind) => systemPlaylistTitle(kind) === title)) {
		playlistTitle = `${title} (imported)`
	}

	// An import must never add videos to a same-titled playlist shared more widely than its own.
	for (;;) {
		const { changes } = db
			.insert(playlistsTable)
			.values({
				userId,
				title: playlistTitle,
				description,
				privacy,
				createdAt: createdAt === undefined ? undefined : new Date(createdAt),
			})
			.onConflictDoNothing()
			.run()

		const playlist = db
			.select({ id: playlistsTable.id, privacy: playlistsTable.privacy })
			.from(playlistsTable)
			.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, playlistTitle)))
			.get()

		invariant(playlist, 'The imported playlist exists after its insert')

		if (!moreOpen(playlist.privacy, privacy)) {
			return { id: playlist.id, created: changes > 0 }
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
