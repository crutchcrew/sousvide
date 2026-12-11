import { type } from 'arktype'

import { addVideo, resolvePlaylist } from '#/features/library/server/library'
import { entryIndex } from '#/features/library/server/playlist-entries'
import { indexId, playlistEntry } from '#/features/library/server/playlist.invidious'
import { isVideoId } from '#/lib/video-query'
import { likedPlaylistChanged } from '#/pages/api/playlists/_liked'
import { invidiousAuthRoute } from '#/server/auth/invidious/route'
import { siteOrigin } from '#/server/csrf'
import { HttpError, parseJson } from '#/server/http'
import { INVIDIOUS_JSON } from '#/server/invidious/http'

const bodySchema = type({ 'videoId?': 'string' }).onUndeclaredKey('delete')

export const POST = invidiousAuthRoute(async ({ user, params, request }) => {
	// Refuse someone else's playlist before reading the body, as upstream does.
	const head = resolvePlaylist(user, params.plid ?? '', { write: true })
	const { videoId } = await parseJson(request, bodySchema, { maxBytes: 1024 })

	if (videoId === undefined || !isVideoId(videoId)) {
		throw new HttpError(400, 'INVALID_VIDEO', `Invalid video id: ${videoId ?? ''}`)
	}

	const written = await addVideo(user, { playlistId: head.id, videoId })

	likedPlaylistChanged(written, user)

	const origin = siteOrigin(request)

	// Where the entry is now: the top for a new one, its own place for a video that was already in.
	const index = entryIndex(head.id, written.entry.rank)

	const response = Response.json(playlistEntry(written.entry, index, origin), {
		...INVIDIOUS_JSON,
		status: 201,
	})

	response.headers.set(
		'Location',
		`${origin}/api/v1/auth/playlists/${head.id}/videos/${indexId(written.entry.rank)}`,
	)

	return response
})

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
