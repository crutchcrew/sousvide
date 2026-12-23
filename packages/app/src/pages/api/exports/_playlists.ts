import { db } from '#/server/db'
import { playlistsTable } from '#/server/db/schema/library'

import { fill } from './_fixtures'

/** Makes the user's own playlists from their titles and videos, each older than the one after it. */
export function addPlaylists(userId: string, playlists: [title: string, videos: string[]][]): void {
	for (const [index, [title, videos]] of playlists.entries()) {
		const { id } = db
			.insert(playlistsTable)
			.values({ userId, title, createdAt: new Date(1000 + index) })
			.returning({ id: playlistsTable.id })
			.get()

		fill(
			id,
			videos.map((videoId, n) => ({ id: videoId, at: 1000 - n })),
		)
	}
}
