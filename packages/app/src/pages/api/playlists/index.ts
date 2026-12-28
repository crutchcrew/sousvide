import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { createPlaylist, playlistsContaining } from '#/features/library/server/library'
import { listPlaylists, type PlaylistRow } from '#/features/library/server/playlist'
import { listPlaylistEntries } from '#/features/library/server/playlist-entries'
import {
	nativePlaylist,
	nativePlaylistEntry,
	nativePlaylistRow,
} from '#/features/library/server/playlist.native'
import { siteOrigin } from '#/server/csrf'
import { PLAYLIST_PRIVACY } from '#/server/db/schema/library'
import { withDeArrowRowTitles } from '#/server/dearrow-titles'
import { parseJson, queryInt, queryString, route, videoIdParam } from '#/server/http'
import type { User } from '#/server/user'
import { enumType } from '#/server/validation'

/** The most videos `?items=` lists per playlist. */
const MAX_ITEMS = 20

const createSchema = type({
	'title?': 'string',
	'description?': 'string',
	'privacy?': enumType(PLAYLIST_PRIVACY),
	'source?': 'string',
}).onUndeclaredKey('delete')

/**
 * The first `limit` videos of a playlist for the overview. Watch later and Liked videos list the
 * most recently added, whatever their manual order; every other playlist lists in its own order.
 */
function firstEntries(row: PlaylistRow, limit: number, viewer: User) {
	const order = row.kind === 'watch_later' || row.kind === 'liked' ? 'addedAt' : 'rank'

	return listPlaylistEntries(row.id, { limit, order, viewer }).entries
}

/**
 * `GET /api/playlists?contains=&items=`: the caller's playlists, `WL`, `LL` and `HL` included,
 * oldest first. `contains=<videoId>` adds `contains` to each, for the save dialog; `items=<1-20>`
 * adds the first n `videos` of each, for the library overview.
 */
export const GET: APIRoute = route.authorized(
	'user',
	async ({ request, user }) => {
		const url = new URL(request.url)
		const options = { origin: siteOrigin(request), now: Math.floor(Date.now() / 1000) }
		const contains = queryString(url, 'contains')
		const items = queryInt(url, 'items', { min: 1, max: MAX_ITEMS, default: 0 })

		const containing =
			contains === null ? null : new Set(playlistsContaining(user.id, videoIdParam(contains)))

		async function nativeRow(row: PlaylistRow) {
			const playlist = nativePlaylistRow(row, user.id, options)

			if (containing !== null) {
				playlist.contains = containing.has(playlist.id)
			}

			if (items > 0) {
				const entries = await withDeArrowRowTitles(user, firstEntries(row, items, user))
				playlist.videos = entries.map((entry) => nativePlaylistEntry(entry, options))
			}

			return playlist
		}

		const playlists = await Promise.all(
			listPlaylists(user, { history: true }).map(async (row) => nativeRow(row)),
		)

		return Response.json({ playlists })
	},
	{ noStore: true },
)

/**
 * `POST /api/playlists`: create a playlist, empty or, with `source`, as a copy of a YouTube
 * playlist. Body `{ title, description?, privacy?, source? }`; `title` is required without
 * `source`. 201 with the playlist and its `Location`; 409 `PLAYLIST_TITLE_TAKEN`.
 */
export const POST: APIRoute = route.authorized(
	'user',
	async ({ request, user }) => {
		const body = await parseJson(request, createSchema, { maxBytes: 4096 })
		const playlist = nativePlaylist(await createPlaylist(user, body), user.id)

		return Response.json(playlist, {
			status: 201,
			headers: { Location: `/api/playlists/${playlist.id}` },
		})
	},
	{ noStore: true },
)
