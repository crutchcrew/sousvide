import { removeVideo, resolvePlaylist } from '#/features/library/server/library'
import { entryVideoId } from '#/features/library/server/playlist-entries'
import { parseIndexId } from '#/features/library/server/playlist.invidious'
import { likedPlaylistChanged } from '#/pages/api/playlists/_liked'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { HttpError } from '#/server/http'

export const DELETE = invidiousAuthRoute(({ user, params }) => {
	const head = resolvePlaylist(user, params.plid ?? '', { write: true })
	const rank = parseIndexId(params.indexId)
	const videoId = rank === null ? null : entryVideoId(head.id, rank)

	if (videoId === null) {
		throw new HttpError(404, 'NOT_FOUND', 'Playlist does not contain index')
	}

	likedPlaylistChanged(removeVideo(user, { playlistId: head.id, videoId }), user)

	return new Response(null, { status: 204 })
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
