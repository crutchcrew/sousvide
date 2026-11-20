import type { playlistContract } from '#/server/invidious/contracts/playlist'
import { authorThumbnails, playlistThumbnail, videoThumbnails } from '#/server/invidious/urls'

import type { YoutubePlaylistDocument } from './youtube-playlist-document'

/** Playlist#to_json from upstream `playlists.cr`; every playlist we serve is public. */
export function playlistJson(
	document: YoutubePlaylistDocument,
	origin: string,
): typeof playlistContract.infer {
	return {
		type: 'playlist',
		title: document.title,
		playlistId: document.id,
		playlistThumbnail: playlistThumbnail(origin, document.thumbnail),
		author: document.author,
		authorId: document.authorId,
		authorUrl: document.authorId === '' ? '' : `/channel/${document.authorId}`,
		subtitle: document.subtitle,
		authorThumbnails: authorThumbnails(origin, document.authorImage),
		description: document.description,
		descriptionHtml: document.descriptionHtml,
		videoCount: document.videoCount,
		viewCount: document.viewCount,
		updated: document.updated,
		isListed: true,
		videos: document.videos.map((video) => ({
			type: 'video',
			title: video.title,
			videoId: video.id,
			author: video.channel.displayName,
			authorId: video.channel.id ?? '',
			authorUrl: `/channel/${video.channel.id ?? ''}`,
			videoThumbnails: videoThumbnails(origin, video.id),
			index: video.index,
			lengthSeconds: video.duration ?? 0,
			liveNow: video.type === 'livestream',
		})),
	}
}
