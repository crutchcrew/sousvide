import { chunks } from '#/server/db/chunks'
import { systemPlaylistTitle } from '#/server/db/schema/library'

import { csvLine } from '../csv'
import { jsonArray } from '../json'
import {
	readHistoryByTime,
	readLiked,
	readPlaylists,
	readSubscriptions,
	readWatchLater,
	type LibraryPlaylist,
	type LibraryPlaylistVideo,
	type LibraryWatch,
} from '../library'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'
import { zipParts, type ZipEntry } from '../zip'

const ROOT = 'Takeout/YouTube and YouTube Music'

const PLAYLISTS = `${ROOT}/playlists`

/** Rows written at a time, so a long list doesn't hold up other requests. */
const PAGE = 1000

const WATCH_LATER = systemPlaylistTitle('watch_later')

const LIKED = systemPlaylistTitle('liked')

/** An importer knows these two lists by their file names, in any case. */
const BUILT_IN = new Set([WATCH_LATER.toLowerCase(), LIKED.toLowerCase()])

const VISIBILITY: Record<LibraryPlaylist['privacy'], string> = {
	public: 'Public',
	unlisted: 'Unlisted',
	private: 'Private',
}

/** Takeout's dates have whole seconds and an offset. */
function timestamp(date: Date): string {
	return `${date.toISOString().slice(0, 19)}+00:00`
}

function* subscriptions(userId: string): Generator<string, undefined> {
	yield csvLine(['Channel Id', 'Channel Url', 'Channel Title'])

	for (const page of chunks(readSubscriptions(userId), PAGE)) {
		yield page
			.map(({ channelId, title }) =>
				csvLine([channelId, `http://www.youtube.com/channel/${channelId}`, title]),
			)
			.join('')
	}
}

function* videoRows(videos: LibraryPlaylistVideo[]): Generator<string, undefined> {
	yield csvLine(['Video ID', 'Playlist Video Creation Timestamp'])

	for (const page of chunks(videos, PAGE)) {
		yield page.map(({ videoId, addedAt }) => csvLine([videoId, timestamp(addedAt)])).join('')
	}
}

function playlistFile(name: string, videos: LibraryPlaylistVideo[]): ZipEntry {
	return { folder: PLAYLISTS, name, suffix: '-videos.csv', content: videoRows(videos) }
}

/** The title for a file name. The user's own “Watch Later” must not be read as the built-in one. */
function fileTitle(title: string): string {
	const trimmed = title.trim()

	return BUILT_IN.has(trimmed.toLowerCase()) ? `${trimmed} (2)` : trimmed
}

const INDEX_HEADER = csvLine([
	'Playlist ID',
	'Add new videos to top',
	'Playlist Description (Original)',
	'Playlist Title (Original)',
	'Playlist Title (Original) Language',
	'Playlist Create Timestamp',
	'Playlist Update Timestamp',
	'Playlist Video Order',
	'Playlist Visibility',
])

/** The index has what a playlist's own file can't: the full title, the description and the visibility. */
function indexRow({
	title,
	description,
	privacy,
	createdAt,
	updatedAt,
}: Omit<LibraryPlaylist, 'videos'>): string {
	return csvLine([
		// The id on YouTube: a playlist made here has none.
		'',
		'True',
		description,
		title,
		'',
		timestamp(createdAt),
		timestamp(updatedAt),
		'Manual',
		VISIBILITY[privacy],
	])
}

function* ownPlaylists(userId: string): Generator<ZipEntry, undefined> {
	const index = [INDEX_HEADER]

	for (const { videos, ...head } of readPlaylists(userId)) {
		index.push(indexRow(head))
		yield playlistFile(fileTitle(head.title), videos)
	}

	// Last, so the playlists are read once.
	yield { folder: PLAYLISTS, name: 'playlists', suffix: '.csv', content: index }
}

function watchEntry({ videoId, title, channelId, channelTitle, watchedAt }: LibraryWatch) {
	const url = `https://www.youtube.com/watch?v=${videoId}`

	return {
		header: 'YouTube',
		// Takeout has the URL in place of a title it doesn't know.
		title: `Watched ${title ?? url}`,
		titleUrl: url,
		// Left out without a channel: FreeTube fails on an empty list.
		subtitles:
			channelId === null
				? undefined
				: [
						{
							name: channelTitle ?? channelId,
							url: `https://www.youtube.com/channel/${channelId}`,
						},
					],
		time: watchedAt.toISOString(),
		products: ['YouTube'],
		activityControls: ['YouTube watch history'],
	}
}

/** Newest first: LibreTube and Invidious go by the order alone. */
function* watches(userId: string): Generator<object[], undefined> {
	for (const page of readHistoryByTime(userId, 'newest')) {
		yield page.map((watch) => watchEntry(watch))
	}
}

function* files({ userId, sections }: ExportRequest): Generator<ZipEntry, undefined> {
	if (sections.has('subscriptions')) {
		yield {
			folder: `${ROOT}/subscriptions`,
			name: 'subscriptions',
			suffix: '.csv',
			content: subscriptions(userId),
		}
	}

	if (sections.has('watchLater')) {
		yield playlistFile(WATCH_LATER, readWatchLater(userId))
	}

	if (sections.has('liked')) {
		yield playlistFile(LIKED, readLiked(userId))
	}

	if (sections.has('playlists')) {
		yield* ownPlaylists(userId)
	}

	if (sections.has('history')) {
		yield {
			folder: `${ROOT}/history`,
			name: 'watch-history',
			suffix: '.json',
			content: jsonArray(watches(userId)),
		}
	}
}

/** The user's library as the YouTube part of a Google Takeout. */
export function writeTakeout(request: ExportRequest): ExportFile {
	return {
		stream: streamParts(zipParts(files(request), request.now)),
		fileName: `takeout-${fileDate(request.now)}.zip`,
		contentType: 'application/zip',
	}
}
