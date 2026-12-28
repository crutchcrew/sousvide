import { SHARE_THUMBNAIL, summarize, type ShareMeta } from '#/lib/share-meta'
import { exactCount } from '#/server/i18n/format'
import * as m from '#/server/i18n/paraglide/messages'
import { thumbnailUrl } from '#/server/proxy-url'
import { publicUrl } from '#/server/public-url'

import type { PlaylistPage } from './playlist-page'

/**
 * What a shared playlist link previews as, or null for the site-wide card. Only playlists anyone
 * with the link can open get their own: YouTube playlists and the user-created lists that are
 * public or unlisted. Private lists and the owner's system lists (watch later, liked, history)
 * say nothing about their contents. A system list never gets here with a non-private `privacy`,
 * because `loadPlaylistPage` leaves it at `private`.
 *
 * The description is built from what the page shows every viewer (the title, count and author), never
 * the owner-only description.
 */
export function playlistShareMeta(
	page: PlaylistPage,
	{
		list,
		requestUrl,
		publicOrigin,
	}: { list: string; requestUrl: URL; publicOrigin?: string | null },
): ShareMeta | null {
	if (page.kind !== 'youtube' && !(page.kind === 'local' && page.privacy !== 'private')) {
		return null
	}

	const youtube = page.kind === 'youtube'
	const videoCount = youtube ? page.header.videoCount : page.videoCount
	const author = youtube ? page.header.author : ''
	const title = youtube ? page.header.title : page.title

	const firstVideoId = youtube
		? page.videos[0]?.id
		: page.videos.find((row) => !row.unavailable)?.videoId

	const parts = ['Playlist', m.videos_count(exactCount(videoCount))]

	if (author !== '') {
		parts.push(`by ${author}`)
	}

	return {
		title,
		description: summarize(parts.join(' · ')),
		url: publicUrl(`/playlist?list=${encodeURIComponent(list)}`, requestUrl, publicOrigin),
		type: 'website',
		image:
			firstVideoId === undefined
				? null
				: {
						url: publicUrl(
							thumbnailUrl(firstVideoId, SHARE_THUMBNAIL.file),
							requestUrl,
							publicOrigin,
						),
						width: SHARE_THUMBNAIL.width,
						height: SHARE_THUMBNAIL.height,
						alt: title,
					},
	}
}
