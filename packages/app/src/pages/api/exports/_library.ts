import { db } from '#/server/db'
import { playlistsTable } from '#/server/db/schema/library'
import type { User } from '#/server/user'
import { apiContextStub } from '#tests/setup/astro'

import { GET as handler } from './[format]'
import { fill } from './_fixtures'

export async function download(user: User, format: string, query = ''): Promise<Response> {
	const request = new Request(`http://localhost/api/exports/${format}${query}`)
	const response = await handler(apiContextStub(request, { params: { format }, locals: { user } }))

	return response
}

/** Makes the user's own playlists from their titles and videos, each older than the one after it. */
export function addPlaylists(userId: string, playlists: [title: string, videos: string[]][]): void {
	for (const [index, [title, videos]] of playlists.entries()) {
		const { id } = db
			.insert(playlistsTable)
			.values({ userId, title, createdAt: new Date(1000 + index) })
			.returning({ id: playlistsTable.id })
			.get()

		if (videos.length > 0) {
			fill(
				id,
				videos.map((videoId, n) => ({ id: videoId, at: 1000 - n })),
			)
		}
	}
}
