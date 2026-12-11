import { resolvePlaylist } from '#/features/library/server/library'
import { readPlaylistHead } from '#/features/library/server/playlist'
import { listPlaylistEntries } from '#/features/library/server/playlist-entries'
import { invidiousPlaylist } from '#/features/library/server/playlist.invidious'
import { PlaylistNotFoundError } from '#/features/library/server/youtube-playlist'
import { getYoutubePlaylistDocument } from '#/features/library/server/youtube-playlist-document'
import { playlistJson } from '#/features/library/server/youtube-playlist.invidious'
import { credentialCovers } from '#/server/auth/invidious/route'
import { siteOrigin } from '#/server/csrf'
import { queryInt, queryString } from '#/server/http'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'
import { isPlaylistId } from '#/server/youtube'

const PAGE_SIZE = 100

/* Crystal's to_i? ignores malformed numbers instead of failing, and so does upstream's route. */
function lenientInt(url: URL, name: string): number | null {
	const raw = queryString(url, name)

	return raw !== null && /^-?\d{1,9}$/u.test(raw) ? Number(raw) : null
}

/* Offset rules from upstream routes/api/v1/misc.cr get_playlist: index, else page, else 0. */
function playlistOffset(url: URL): number {
	const index = lenientInt(url, 'index')
	const page = lenientInt(url, 'page')

	return index ?? (page === null ? 0 : (page - 1) * PAGE_SIZE)
}

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: {
		request: Request
		url: URL
		params: { plid?: string }
		locals: { user: User | null; apiToken?: { id: string; scopes: string[] } | null }
	}) => {
		const plid = ctx.params.plid ?? ''

		/* Our own library playlists first: public and unlisted ones in the upstream shape. */
		if (readPlaylistHead(plid) !== null) {
			/*
			 * An API token reads a private playlist here only where its scopes let it through
			 * `/api/v1/auth/playlists/:plid`; any other token is a signed-out viewer.
			 */
			const viewer = credentialCovers(ctx.locals.apiToken, `GET:playlists/${plid}`)
				? ctx.locals.user
				: null

			const head = resolvePlaylist(viewer, plid, { write: false })
			const page = queryInt(ctx.url, 'page', { min: 1, max: 100_000, default: 1 })
			const offset = (page - 1) * PAGE_SIZE
			const { entries } = listPlaylistEntries(head.id, { offset })

			return Response.json(
				invidiousPlaylist(head, { entries, offset }, siteOrigin(ctx.request)),
				INVIDIOUS_JSON,
			)
		}

		if (!plid.startsWith('UC') && !isPlaylistId(plid)) {
			return Response.json(
				{ error: 'Playlist does not exist.' },
				{ ...INVIDIOUS_JSON, status: 404 },
			)
		}

		/* Mixes are a separate upstream endpoint we don't serve. */
		if (plid.startsWith('RD')) {
			return Response.json(
				{ error: 'Playlist does not exist.' },
				{ ...INVIDIOUS_JSON, status: 404 },
			)
		}

		try {
			const document = await getYoutubePlaylistDocument(
				/* Upstream maps a channel id to its uploads playlist. */
				plid.startsWith('UC') ? `UU${plid.slice(2)}` : plid,
				{ offset: playlistOffset(ctx.url), continuation: queryString(ctx.url, 'continuation') },
			)

			return Response.json(playlistJson(document, siteOrigin(ctx.request)), INVIDIOUS_JSON)
		} catch (error) {
			if (error instanceof PlaylistNotFoundError) {
				return Response.json(
					{ error: 'Playlist does not exist.' },
					{ ...INVIDIOUS_JSON, status: 404 },
				)
			}

			throw error
		}
	},
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
