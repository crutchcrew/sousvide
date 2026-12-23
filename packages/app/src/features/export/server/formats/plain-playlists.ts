import { systemPlaylistTitle, type PlaylistKind } from '#/server/db/schema/library'

import { readLiked, readPlaylists, readWatchLater, type LibraryPlaylistVideo } from '../library'
import type { ExportRequest } from '../writer'

export interface PlainPlaylist {
	title: string
	/** From the top. */
	videos: LibraryPlaylistVideo[]
}

function* builtIn(
	kind: PlaylistKind,
	videos: LibraryPlaylistVideo[],
): Generator<PlainPlaylist, undefined> {
	// Every account has these, used or not; an unused one would only be clutter in another app.
	if (videos.length > 0) {
		yield { title: systemPlaylistTitle(kind), videos }
	}
}

/**
 * The chosen playlists, the user's own first, for an app where Watch later and Liked are playlists like any other. One is in
 * memory at a time.
 */
export function* plainPlaylists({
	userId,
	sections,
}: ExportRequest): Generator<PlainPlaylist, undefined> {
	if (sections.has('playlists')) {
		yield* readPlaylists(userId)
	}

	if (sections.has('liked')) {
		yield* builtIn('liked', readLiked(userId))
	}

	if (sections.has('watchLater')) {
		yield* builtIn('watch_later', readWatchLater(userId))
	}
}
