import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { deletePlaylist, resolvePlaylist, updatePlaylist } from '#/features/library/server/library'
import {
	isSystemPlaylistAlias,
	playlistViewer,
	readPlaylistHead,
} from '#/features/library/server/playlist'
import { listPlaylistEntries } from '#/features/library/server/playlist-entries'
import { nativePlaylist, nativePlaylistEntry } from '#/features/library/server/playlist.native'
import { PlaylistNotFoundError } from '#/features/library/server/youtube-playlist'
import { getYoutubePlaylistPage } from '#/features/library/server/youtube-playlist-document'
import { siteOrigin } from '#/server/csrf'
import { PLAYLIST_PRIVACY } from '#/server/db/schema/library'
import { withDeArrowRowTitles, withDeArrowTitles } from '#/server/dearrow-titles'
import { HttpError, noContent, parseJson, playlistIdParam, queryString, route } from '#/server/http'
import { playlistThumbnail } from '#/server/invidious/urls'
import { parseHistoryQuery } from '#/server/library'
import { enumType } from '#/server/validation'
import { nativeVideoCard } from '#/server/video-card.native'
import { signedAvatarUrl } from '#/server/video.native'
import { isPlaylistId } from '#/server/youtube'

const updateSchema = type({
	'title?': 'string',
	'description?': 'string',
	'privacy?': enumType(PLAYLIST_PRIVACY),
}).onUndeclaredKey('delete')

/** The id YouTube knows the playlist by: a channel id stands for its uploads. Null for anything else. */
function youtubePlaylistId(id: string): string | null {
	if (id.startsWith('UC')) {
		return `UU${id.slice(2)}`
	}

	return isPlaylistId(id) ? id : null
}

/**
 * `GET /api/playlists/:playlistId`: a library playlist this caller may see (`?cursor=&q=`), else
 * the YouTube playlist of that id (`?cursor=`). Both list 100 videos a page and answer
 * `nextCursor`, null on the last page. `WL`, `LL` and `HL` are the caller's own system playlists;
 * `q` keeps the entries whose video or channel title contains every word of it. `viewer` says what
 * the caller may do with either.
 */
export const GET: APIRoute = route.public(
	async ({ params, request, locals }) => {
		const id = playlistIdParam(params.playlistId)
		const url = new URL(request.url)
		const cursor = queryString(url, 'cursor') ?? undefined
		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }

		if (isSystemPlaylistAlias(id) || readPlaylistHead(id) !== null) {
			const head = resolvePlaylist(locals.user, id, { write: false })
			const query = parseHistoryQuery(queryString(url, 'q'))

			if (query === null) {
				throw new HttpError(400, 'INVALID_QUERY', 'Query is longer than 200 characters')
			}

			/* Every library playlist shows the viewer's progress, as the web page does. On history the probe joins the same rows, so it is the entry's own. */
			const page = listPlaylistEntries(head.id, { cursor, query, viewer: locals.user })
			const entries = await withDeArrowRowTitles(locals.user, page.entries)

			return Response.json({
				...nativePlaylist(head, locals.user?.id ?? null),
				videos: entries.map((entry) => nativePlaylistEntry(entry, options)),
				nextCursor: page.nextCursor,
			})
		}

		const youtubeId = youtubePlaylistId(id)

		if (youtubeId === null) {
			throw new HttpError(404, 'PLAYLIST_NOT_FOUND', 'Playlist does not exist.')
		}

		try {
			const document = await getYoutubePlaylistPage(youtubeId, cursor)
			const videos = await withDeArrowTitles(locals.user, document.videos)

			return Response.json({
				...document,
				authorImage: signedAvatarUrl(document.authorImage, options),
				thumbnail: playlistThumbnail(options.origin, document.thumbnail, options.now),
				videos: videos.map((video) => nativeVideoCard(video, options)),
				viewer: playlistViewer(null, locals.user?.id ?? null),
			})
		} catch (error) {
			if (error instanceof PlaylistNotFoundError) {
				throw new HttpError(404, 'PLAYLIST_NOT_FOUND', 'Playlist does not exist.')
			}

			throw error
		}
	},
	{ noStore: true },
)

/**
 * `PATCH /api/playlists/:playlistId`: change the title, description or privacy. 200 with the
 * playlist; 403 for a system playlist; 409 `PLAYLIST_TITLE_TAKEN`.
 */
export const PATCH: APIRoute = route.authorized(
	'user',
	async ({ request, params, user }) => {
		const playlistId = playlistIdParam(params.playlistId)

		// Refuse someone else's playlist before reading the body.
		resolvePlaylist(user, playlistId, { write: true })

		const body = await parseJson(request, updateSchema, { maxBytes: 4096 })

		return Response.json(nativePlaylist(updatePlaylist(user, { playlistId, ...body }), user.id))
	},
	{ noStore: true },
)

/** `DELETE /api/playlists/:playlistId`: delete the playlist and its entries. 204; 403 for a system playlist. */
export const DELETE: APIRoute = route.authorized(
	'user',
	({ params, user }) => {
		deletePlaylist(user, playlistIdParam(params.playlistId))

		return noContent()
	},
	{ noStore: true },
)
