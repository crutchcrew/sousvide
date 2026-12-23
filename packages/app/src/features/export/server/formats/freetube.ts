import { chunks } from '#/server/db/chunks'

import {
	readHistory,
	readLiked,
	readPlaylists,
	readSubscriptions,
	readWatchLater,
	type LibraryPlaylistVideo,
	type LibraryVideo,
} from '../library'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'
import { zipParts, type ZipEntry } from '../zip'

/*
 * FreeTube's own exports: a file per kind of data with a JSON object per line. FreeTube drops what
 * follows the last newline and fails on an empty line, so every line ends in one newline and a file
 * with nothing in it is empty.
 */

/** Videos written at a time, so a long playlist doesn't hold up other requests. */
const PAGE = 1000

/**
 * The playlists every FreeTube has. It finds a playlist by id or by exact name, and an imported
 * one replaces the description, so these are FreeTube's own.
 */
const FAVORITES = {
	_id: 'favorites',
	playlistName: 'Favorites',
	description: 'Your favorite videos',
}

const WATCH_LATER = {
	_id: 'watchLater',
	playlistName: 'Watch Later',
	description: 'Videos to watch later',
}

/** The keys all of FreeTube's videos have. It takes only text for a title. */
function videoOf({ videoId, title, channelId, channelTitle }: LibraryVideo) {
	return {
		videoId,
		title: title ?? '',
		author: channelTitle ?? '',
		authorId: channelId ?? '',
		type: 'video',
	}
}

/** LibreTube reads this file too, and one length that isn't a whole number fails all of it. */
function playlistVideo(video: LibraryPlaylistVideo) {
	return {
		...videoOf(video),
		lengthSeconds: Math.round(video.duration ?? 0),
		timeAdded: video.addedAt.getTime(),
	}
}

function* playlistLine(
	head: { playlistName: string; description: string; _id?: string },
	videos: LibraryPlaylistVideo[],
): Generator<string, undefined> {
	yield `${JSON.stringify(head).slice(0, -1)},"videos":[`

	let separator = ''

	for (const page of chunks(videos, PAGE)) {
		yield separator + page.map((video) => JSON.stringify(playlistVideo(video))).join(',')
		separator = ','
	}

	yield ']}\n'
}

/** The title as FreeTube keeps it, without the spaces around it, and different from every one in `taken`. */
function playlistName(title: string, taken: Set<string>): string {
	const trimmed = title.trim()
	let name = trimmed

	for (let number = 2; taken.has(name); number += 1) {
		name = `${trimmed} (${number})`
	}

	taken.add(name)

	return name
}

function* profiles(userId: string): Generator<string, undefined> {
	const subscriptions = readSubscriptions(userId).map(({ channelId, title }) => ({
		id: channelId,
		name: title,
		thumbnail: null,
	}))

	yield `${JSON.stringify({
		_id: 'allChannels',
		name: 'All Channels',
		bgColor: '#000000',
		textColor: '#FFFFFF',
		subscriptions,
	})}\n`
}

function* playlists({ userId, sections }: ExportRequest): Generator<string, undefined> {
	if (sections.has('liked')) {
		yield* playlistLine(FAVORITES, readLiked(userId))
	}

	if (sections.has('watchLater')) {
		yield* playlistLine(WATCH_LATER, readWatchLater(userId))
	}

	if (sections.has('playlists')) {
		// A user's own playlist of either name would be merged into the built-in one.
		const taken = new Set([FAVORITES.playlistName, WATCH_LATER.playlistName])

		for (const { title, description, videos } of readPlaylists(userId)) {
			yield* playlistLine({ playlistName: playlistName(title, taken), description }, videos)
		}
	}
}

/**
 * Every key here is required: FreeTube skips a watch without one, even when its value is unknown.
 * `_id` stays out: FreeTube clears its history before it writes the new one, so an id that is taken
 * would leave it empty.
 */
function* history(userId: string): Generator<string, undefined> {
	for (const page of readHistory(userId)) {
		yield page
			.map(
				(watch) =>
					`${JSON.stringify({
						...videoOf(watch),
						published: null,
						description: '',
						lengthSeconds: watch.duration,
						// Without a saved position the video counts as watched: see `isWatched`.
						watchProgress: watch.progress ?? watch.duration ?? 0,
						timeWatched: watch.watchedAt.getTime(),
						isLive: false,
					})}\n`,
			)
			.join('')
	}
}

function* files(request: ExportRequest): Generator<ZipEntry, undefined> {
	const { userId, sections } = request

	if (sections.has('subscriptions')) {
		yield { name: 'freetube-profiles', suffix: '.db', content: profiles(userId) }
	}

	if (sections.has('playlists') || sections.has('liked') || sections.has('watchLater')) {
		yield { name: 'freetube-playlists', suffix: '.db', content: playlists(request) }
	}

	if (sections.has('history')) {
		yield { name: 'freetube-history', suffix: '.db', content: history(userId) }
	}
}

/** The user's library as the files FreeTube imports, in one ZIP to unpack first. */
export function writeFreeTube(request: ExportRequest): ExportFile {
	return {
		stream: streamParts(zipParts(files(request), request.now)),
		fileName: `freetube-${fileDate(request.now)}.zip`,
		contentType: 'application/zip',
	}
}
