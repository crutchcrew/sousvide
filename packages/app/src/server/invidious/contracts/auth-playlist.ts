/* Upstream src/invidious/playlists.cr InvidiousPlaylist#to_json and PlaylistVideo#to_json at
 * UPSTREAM.sha (57cc097). The playlist list sends `videos: []`; the detail route fills it.
 * `privacy` is an addition requested by the story brief (upstream never sends it). */
import { type } from 'arktype'

export const playlistVideoContract = type({
	'+': 'reject',
	type: '"video"',
	title: 'string',
	videoId: 'string',
	author: 'string',
	authorId: 'string',
	authorUrl: 'string',
	videoThumbnails: type({
		'+': 'reject',
		quality: 'string',
		url: 'string',
		width: 'number',
		height: 'number',
	}).array(),
	index: 'number',
	indexId: 'string',
	lengthSeconds: 'number',
	liveNow: 'boolean',
})

export const invidiousPlaylistContract = type({
	'+': 'reject',
	type: '"invidiousPlaylist"',
	title: 'string',
	playlistId: 'string',
	author: 'string',
	authorId: 'null',
	authorUrl: 'null',
	authorThumbnails: 'never[]',
	description: 'string',
	descriptionHtml: 'string',
	videoCount: 'number',
	viewCount: 'number',
	updated: 'number',
	isListed: 'boolean',
	privacy: '"Public" | "Unlisted" | "Private"',
	videos: playlistVideoContract.array(),
})
