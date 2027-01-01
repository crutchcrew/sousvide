import type { VideoUrlOptions } from '#/server/invidious/video-formats'
import type { PlaylistVideoRow } from '#/server/library'
import { signedThumbnailUrl } from '#/server/video.native'

import {
	playlistAlias,
	playlistViewer,
	type PlaylistHead,
	type PlaylistRow,
	type PlaylistViewer,
} from './playlist'

/*
 * The native serializers of a library playlist; `playlist.ts` loads what they take. A document
 * names the caller's own system playlists `WL`, `LL` and `HL`, never by the id that holds their
 * user id, and carries signed image URLs, so a client builds neither.
 */

type ImageOptions = Pick<VideoUrlOptions, 'origin' | 'now'>

/** The head of a playlist: what `POST` and `PATCH` answer, and the top of `GET /api/playlists/:id`. */
export interface NativePlaylist extends Omit<PlaylistHead, 'userId'> {
	/** What the caller may do with it; null for an anonymous caller. */
	viewer: PlaylistViewer | null
}

/**
 * An entry of a library playlist. The rank stays on the server: a client moves a video by naming
 * the one it goes after. So does the Invidious `indexId`: this API names an entry by its video.
 */
export interface NativePlaylistEntry extends Omit<PlaylistVideoRow, 'rank' | 'indexId'> {
	/** Signed 480x360 `hqdefault`; always loads. */
	thumbnailUrl: string
}

/** A row of `GET /api/playlists`. */
export interface NativePlaylistRow extends Pick<
	PlaylistRow,
	'id' | 'kind' | 'title' | 'videoCount' | 'updatedAt' | 'privacy' | 'firstVideoId'
> {
	/** The signed cover of the top video; null for an empty playlist. */
	thumbnailUrl: string | null
	/** With `?contains=`: whether the playlist holds that video. */
	contains?: boolean
	/** With `?items=`: the first videos of the playlist. */
	videos?: NativePlaylistEntry[]
}

export function nativePlaylist(head: PlaylistHead, viewerId: string | null): NativePlaylist {
	return {
		id: playlistAlias(head, viewerId),
		kind: head.kind,
		title: head.title,
		description: head.description,
		privacy: head.privacy,
		videoCount: head.videoCount,
		updatedAt: head.updatedAt,
		author: head.author,
		viewer: playlistViewer(head, viewerId),
	}
}

export function nativePlaylistRow(
	row: PlaylistRow,
	viewerId: string,
	options: ImageOptions,
): NativePlaylistRow {
	return {
		id: playlistAlias(row, viewerId),
		kind: row.kind,
		title: row.title,
		videoCount: row.videoCount,
		updatedAt: row.updatedAt,
		privacy: row.privacy,
		firstVideoId: row.firstVideoId,
		thumbnailUrl: row.firstVideoId === null ? null : signedThumbnailUrl(row.firstVideoId, options),
	}
}

export function nativePlaylistEntry(
	row: PlaylistVideoRow,
	options: ImageOptions,
): NativePlaylistEntry {
	return {
		videoId: row.videoId,
		addedAt: row.addedAt,
		progress: row.progress,
		title: row.title,
		originalTitle: row.originalTitle,
		channelId: row.channelId,
		channelTitle: row.channelTitle,
		duration: row.duration,
		views: row.views,
		type: row.type,
		publishedAt: row.publishedAt,
		scheduledAt: row.scheduledAt,
		startedAt: row.startedAt,
		membersOnly: row.membersOnly,
		unavailable: row.unavailable,
		updatedAt: row.updatedAt,
		thumbnailUrl: signedThumbnailUrl(row.videoId, options),
	}
}
