import { systemPlaylistTitle } from '#/server/db/schema/library'

import {
	readLiked,
	readPlaylists,
	readWatchLater,
	type LibraryPlaylist,
	type LibraryPlaylistVideo,
} from './library'
import type { ExportRequest } from './writer'

export type PlainPlaylist = Pick<LibraryPlaylist, 'title' | 'description' | 'privacy'> & {
	/** From the top. */
	videos: LibraryPlaylistVideo[]
}

const BUILT_IN = [
	{ section: 'liked', kind: 'liked', read: readLiked },
	{ section: 'watchLater', kind: 'watch_later', read: readWatchLater },
] as const

/**
 * The chosen playlists for an app where Liked and Watch later are playlists like any other: the
 * user's own, then those two. One is in memory at a time.
 */
export function* plainPlaylists({
	userId,
	sections,
}: ExportRequest): Generator<PlainPlaylist, undefined> {
	if (sections.has('playlists')) {
		yield* readPlaylists(userId)
	}

	for (const { section, kind, read } of BUILT_IN) {
		const videos = sections.has(section) ? read(userId) : []

		// Every account has these, used or not; an unused one would only be clutter in another app.
		if (videos.length > 0) {
			yield { title: systemPlaylistTitle(kind), description: '', privacy: 'private', videos }
		}
	}
}
