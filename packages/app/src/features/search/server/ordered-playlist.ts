import { YTNodes } from 'youtubei.js'

import type { SearchPlaylistData } from '#/server/invidious/search-types'
import { lockupPlaylistThumbnail } from '#/server/playlist-thumbnail'
import { parseViewCount } from '#/server/youtube'

import { lockupVerified } from './lockup-metadata'
import { parseSearchPlaylist } from './playlist'

export function orderedPlaylist(
	node: YTNodes.Playlist | YTNodes.LockupView,
): SearchPlaylistData | null {
	if (node instanceof YTNodes.Playlist) {
		const { author } = node

		return {
			id: node.id,
			title: node.title.text ?? '',
			thumbnailUrl: node.thumbnails[0]?.url ?? null,
			author: 'name' in author ? author.name : (author.text ?? ''),
			authorId: 'id' in author ? author.id : '',
			verified: 'is_verified' in author && author.is_verified === true,
			videoCount: parseViewCount(node.video_count.text),
			videos: node.first_videos.filterType(YTNodes.PlaylistVideo).map((video) => ({
				id: video.id,
				title: video.title.text ?? '',
				lengthSeconds: video.duration.seconds,
			})),
		}
	}

	return lockupPlaylist(node)
}

function lockupPlaylist(node: YTNodes.LockupView): SearchPlaylistData | null {
	const playlist = parseSearchPlaylist(node)

	if (!playlist) {
		return null
	}

	const parts = (node.metadata?.metadata?.metadata_rows ?? []).flatMap(
		(row) => row.metadata_parts ?? [],
	)

	const author = parts.find((part) => part.text?.endpoint !== undefined)?.text

	return {
		id: playlist.id,
		title: playlist.title,
		thumbnailUrl: lockupPlaylistThumbnail(node),
		author: author?.text ?? parts[0]?.text?.text ?? '',
		authorId: lockupAuthorId(author?.endpoint?.metadata.url),
		verified: lockupVerified(node),
		videoCount: parseViewCount(
			parts.find((part) => /videos?/iu.test(part.text?.text ?? ''))?.text?.text,
		),
		videos: [],
	}
}

function lockupAuthorId(url: string | undefined): string {
	return url?.match(/\/channel\/(?<id>UC[^/?]+)/u)?.groups?.id ?? ''
}
