import {
	PLAYLIST_KINDS,
	systemPlaylistTitle,
	type PLAYLIST_PRIVACY,
} from '#/server/db/schema/library'
import { isChannelId, isVideoId } from '#/server/youtube'

import { jsonArray, jsonRows } from './json'
import {
	readHistoryByTime,
	readLiked,
	readPlaylists,
	readSubscriptions,
	readWatchLater,
	type LibraryPlaylist,
} from './library'
import type { ExportRequest } from './writer'

/** How the apps that read an Invidious export differ. */
export interface InvidiousReader {
	/** Which watch the reader expects first. */
	first: 'newest' | 'oldest'
	/** The most videos a playlist may have; a longer one is split. */
	maxVideos: number
	/** The longest title, in what `sizeOf` measures one character by. */
	maxTitle: number
	sizeOf: (character: string) => number
	/** Whether to write empty `preferences`, the mark of a file made for TubeHaus. */
	emptyPreferences: boolean
	/** Whether the reader keeps a playlist's description and privacy; if not, the file doesn't tell them. */
	details: boolean
}

type Playlist = Pick<LibraryPlaylist, 'title' | 'description' | 'privacy'> & {
	videos: { videoId: string }[]
}

const PRIVACY: Record<(typeof PLAYLIST_PRIVACY)[number], string> = {
	public: 'Public',
	unlisted: 'Unlisted',
	private: 'Private',
}

const UNTITLED = 'Playlist'

/** The user's playlists, then the built-in lists, which the readers know only as playlists. */
function* playlists({ userId, sections }: ExportRequest): Generator<Playlist, undefined> {
	if (sections.has('playlists')) {
		yield* readPlaylists(userId)
	}

	const lists = [
		{ section: 'liked', kind: 'liked', read: readLiked },
		{ section: 'watchLater', kind: 'watch_later', read: readWatchLater },
	] as const

	for (const { section, kind, read } of lists) {
		const videos = sections.has(section) ? read(userId) : []

		if (videos.length > 0) {
			yield { title: systemPlaylistTitle(kind), description: '', privacy: 'private', videos }
		}
	}
}

/** Cuts a title so that it still fits with `ending`, never inside a character. */
function cut(title: string, ending: string, { maxTitle, sizeOf }: InvidiousReader): string {
	let room = maxTitle - ending.length
	let kept = ''

	for (const { segment } of new Intl.Segmenter().segment(title)) {
		room -= sizeOf(segment)

		if (room < 0) {
			break
		}

		kept += segment
	}

	// Empty when one character with many marks on it is longer than a title.
	return `${kept.trimEnd() || UNTITLED}${ending}`
}

/** The title our own import gives a playlist: one named like a built-in list gets a suffix there. */
function importedTitle(title: string): string {
	return PLAYLIST_KINDS.some((kind) => systemPlaylistTitle(kind) === title)
		? `${title} (imported)`
		: title
}

/**
 * A title no other playlist of the file has, nor gets in our own import: that and TubeHaus merge
 * playlists with the same one.
 */
function uniqueTitle(
	title: string,
	{ part, reader, taken }: { part: number; reader: InvidiousReader; taken: Set<string> },
): string {
	const ending = part === 1 ? '' : ` (part ${part})`
	let unique = cut(title, ending, reader)

	for (let number = 2; taken.has(importedTitle(unique)); number += 1) {
		unique = cut(title, `${ending} (${number})`, reader)
	}

	taken.add(importedTitle(unique))

	return unique
}

function* playlistRows(
	request: ExportRequest,
	reader: InvidiousReader,
): Generator<object[], undefined> {
	const taken = new Set<string>()

	for (const { title, description, privacy, videos } of playlists(request)) {
		// Invidious drops angle brackets from a title, and its database refuses a NUL.
		const plain =
			title
				.toWellFormed()
				.replaceAll(/[\p{Cc}<>]/gu, ' ')
				.trim() || UNTITLED

		const ids = videos.map(({ videoId }) => videoId).filter((id) => isVideoId(id))

		// An empty playlist is a part too.
		for (let start = 0; start === 0 || start < ids.length; start += reader.maxVideos) {
			const part = start / reader.maxVideos + 1

			yield [
				{
					title: uniqueTitle(plain, { part, reader, taken }),
					description: reader.details ? description.toWellFormed().replaceAll('\0', '') : '',
					privacy: PRIVACY[reader.details ? privacy : 'private'],
					videos: ids.slice(start, start + reader.maxVideos),
				},
			]
		}
	}
}

function* watchedIds(userId: string, first: 'newest' | 'oldest'): Generator<string[], undefined> {
	for (const page of readHistoryByTime(userId, first)) {
		yield page.map(({ videoId }) => videoId).filter((id) => isVideoId(id))
	}
}

/**
 * The JSON an Invidious instance exports, in pieces. Ids are checked again: one that Invidious
 * doesn't take ends its import halfway. `subscriptions` is always there, as TubeHaus knows the file by it.
 */
export function* invidiousJson(
	request: ExportRequest,
	reader: InvidiousReader,
): Generator<string, undefined> {
	const { userId, sections } = request
	const channels = sections.has('subscriptions') ? readSubscriptions(userId) : []

	yield '{\n"subscriptions":'
	yield* jsonRows(channels.map(({ channelId }) => channelId).filter((id) => isChannelId(id)))

	if (reader.emptyPreferences) {
		yield ',\n"preferences":{}'
	}

	if (sections.has('history')) {
		yield ',\n"watch_history":'
		yield* jsonArray(watchedIds(userId, reader.first))
	}

	if (sections.has('playlists') || sections.has('liked') || sections.has('watchLater')) {
		yield ',\n"playlists":'
		yield* jsonArray(playlistRows(request, reader))
	}

	yield '}\n'
}
