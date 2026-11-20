/* Src/invidious/playlists.cr Playlist#to_json and PlaylistVideo#to_json at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

const thumbnail = type({ '+': 'reject', url: 'string', width: 'number', height: 'number' })

const videoThumbnail = type({
	'+': 'reject',
	quality: 'string',
	url: 'string',
	width: 'number',
	height: 'number',
})

export const playlistContract = type({
	'+': 'reject',
	type: '"playlist"',
	title: 'string',
	playlistId: 'string',
	playlistThumbnail: 'string | null',
	author: 'string',
	authorId: 'string',
	authorUrl: 'string',
	subtitle: 'string | null',
	authorThumbnails: thumbnail.array(),
	description: 'string',
	descriptionHtml: 'string',
	videoCount: 'number',
	viewCount: 'number',
	updated: 'number',
	isListed: 'boolean',
	videos: type({
		'+': 'reject',
		type: '"video"',
		title: 'string',
		videoId: 'string',
		author: 'string',
		authorId: 'string',
		authorUrl: 'string',
		videoThumbnails: videoThumbnail.array(),
		index: 'number',
		lengthSeconds: 'number',
		liveNow: 'boolean',
	}).array(),
})
