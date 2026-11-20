import { PlaylistNotFoundError } from '#/features/library/server/youtube-playlist'
import { getYoutubePlaylistDocument } from '#/features/library/server/youtube-playlist-document'
import { siteOrigin } from '#/server/csrf'
import { queryString } from '#/server/http'
import { atomError, atomFeed, atomResponse } from '#/server/invidious/atom'
import { invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'
import { isPlaylistId } from '#/server/youtube'

export const GET = invidiousRoute(
	{ access: 'instance' },
	async (ctx: {
		request: Request
		url: URL
		params: { plid?: string }
		locals: { user: User | null }
	}) => {
		const plid = ctx.params.plid ?? ''

		if (!isPlaylistId(plid)) {
			return atomError('Invalid playlist id provided.', 400)
		}

		/* Mixes and Invidious-local playlists don't exist for us. */
		if (plid.startsWith('RD') || plid.startsWith('IV')) {
			return atomError('Playlist does not exist.', 404)
		}

		try {
			const document = await getYoutubePlaylistDocument(plid, { offset: 0, continuation: null })
			const origin = siteOrigin(ctx.request)

			const entries = document.videos.map((video) => ({
				id: video.id,
				channelId: video.channel.id ?? '',
				title: video.title,
				author: video.channel.displayName,
				/* Playlist entries don't carry an upload time, so the playlist's own update time stands in. */
				published:
					video.publishedAt === null ? document.updated : Math.floor(video.publishedAt / 1000),
				views: video.views,
			}))

			const feed = atomFeed({
				self: ctx.url.pathname + ctx.url.search,
				origin,
				id: `iv:playlist:${document.id}`,
				idElement: { name: 'iv:playlistId', value: document.id },
				title: document.title,
				alternate: `${origin}/playlist?list=${document.id}`,
				author: {
					name: document.author,
					uri: document.authorId === '' ? null : `${origin}/channel/${document.authorId}`,
				},
				query: new URLSearchParams(queryString(ctx.url, 'params') ?? ''),
				entries,
			})

			return atomResponse(feed)
		} catch (error) {
			if (error instanceof PlaylistNotFoundError) {
				return atomError('Playlist does not exist.', 404)
			}

			throw error
		}
	},
)
