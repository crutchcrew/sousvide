import type { APIRoute } from 'astro'

import { clearPlaylist } from '#/features/library/server/library'
import { likedPlaylistChanged } from '#/pages/api/playlists/_liked'
import { noContent, playlistIdParam, route } from '#/server/http'

/**
 * `DELETE /api/playlists/:playlistId/videos`: remove every video from the playlist; 204. On `HL`
 * it clears the watch history, and on `LL` every like.
 */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ params, user }) => {
		likedPlaylistChanged(clearPlaylist(user, playlistIdParam(params.playlistId)), user)

		return noContent()
	},
	{ noStore: true },
)
