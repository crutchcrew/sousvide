import { createInvariant, type Invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'

import { isPlaylistRow, isSubscriptionRow } from '#/lib/takeout-content'
import { isVideoId } from '#/lib/video-query'
import type { PlaylistKind } from '#/server/db/schema/library'
import { isChannelId } from '#/server/youtube'

import { columnsOf, parseCsvTable, TakeoutFormatError } from './csv'
import { jsonArrayElements, JsonArrayError } from './json-array'

export { TakeoutFormatError } from './csv'

export { UnrecognizedFormatError } from './format-errors'

/**
 * Parsers for the YouTube part of a Google Takeout export. They are pure: no I/O, and malformed
 * rows are skipped and counted rather than aborting the import.
 */

export const takeoutInvariant: Invariant = createInvariant(TakeoutFormatError)

export interface ParsedSubscription {
	channelId: string
	title: string
}

export interface ParsedPlaylist {
	title: string
	/** Takeout files that map onto a built-in playlist; null for the user's own playlists. */
	kind: Exclude<PlaylistKind, 'history'> | null
	videos: { videoId: string; addedAt: number }[]
}

export interface ParsedHistoryEntry {
	videoId: string
	watchedAt: number
	/** Null when the takeout has no real title, e.g. for videos deleted since they were watched. */
	title: string | null
	channelId: string | null
	channelTitle: string | null
}

export interface Parsed<T> {
	items: T[]
	/** Rows that were present but unusable (bad id, missing timestamp, ads, removed videos…). */
	skipped: number
}

/** `subscriptions/subscriptions.csv`: `Channel ID,Channel URL,Channel title`. */
export function parseSubscriptions(csv: string): Parsed<ParsedSubscription> {
	const table = parseCsvTable(csv)
	const names = columnsOf(table, ['channel id', 'channel url', 'channel title'], isSubscriptionRow)
	takeoutInvariant(names, 'Not a subscriptions file: no “Channel ID” column')
	const [idColumn, , titleColumn = ''] = names
	const { records } = table

	const items: ParsedSubscription[] = []

	for (const record of records) {
		const channelId = record[idColumn]

		if (!isChannelId(channelId)) {
			continue
		}

		items.push({ channelId, title: record[titleColumn] || channelId })
	}

	return { items, skipped: records.length - items.length }
}

/**
 * One `playlists/<title>-videos.csv` file (`Video ID,Playlist video creation timestamp`). The
 * playlist title exists only in the file name. Returns null for `playlists.csv`, the index of
 * playlists, which lists no videos.
 */
export function parsePlaylist(
	fileName: string,
	csv: string,
	now = Date.now(),
): { playlist: ParsedPlaylist; skipped: number } | null {
	const table = parseCsvTable(csv)
	const { columns, records } = table

	if (!columns.includes('video id') && columns.includes('playlist id')) {
		return null
	}

	const names = columnsOf(table, ['video id', 'playlist video creation timestamp'], isPlaylistRow)

	takeoutInvariant(names, () => `“${fileName}” is not a playlist file: no “Video ID” column`)
	const [idColumn, addedColumn] = names

	const title = playlistTitle(fileName)
	const kind = TAKEOUT_PLAYLIST_KINDS[title.toLowerCase()] ?? null

	const videos = new Map<string, number>()

	for (const record of records) {
		const videoId = record[idColumn]

		if (!videoId || !isVideoId(videoId)) {
			continue
		}

		const addedAt = Date.parse(record[addedColumn] ?? '')
		videos.set(videoId, Number.isNaN(addedAt) ? now : addedAt)
	}

	return {
		playlist: {
			title,
			kind,
			videos: [...videos].map(([videoId, addedAt]) => ({ videoId, addedAt })),
		},
		skipped: records.length - videos.size,
	}
}

// oxlint-disable-next-line anti-slop/no-known-value-widening
const TAKEOUT_PLAYLIST_KINDS: Record<string, ParsedPlaylist['kind']> = {
	'watch later': 'watch_later',
	'liked videos': 'liked',
}

/** `Watch later-videos.csv` / `Watch later videos.csv` → `Watch later`. */
export function playlistTitle(fileName: string): string {
	// oxlint-disable-next-line typescript/no-non-null-assertion
	const base = fileName
		// oxlint-disable-next-line eslint/require-unicode-regexp
		.split(/[\\/]/)
		.pop()!
		// oxlint-disable-next-line eslint/require-unicode-regexp
		.replace(/\.csv$/i, '')

	// oxlint-disable-next-line eslint/require-unicode-regexp
	return base.replace(/[-\s]videos$/i, '').trim() || base
}

const rawHistoryEntry = type({
	'header?': 'unknown',
	'title?': 'unknown',
	'titleUrl?': 'unknown',
	'subtitles?': 'unknown',
	'time?': 'unknown',
})

/** Channel data on a history entry; when it doesn't parse, the entry is kept without a channel. */
const historyChannels = type({ 'name?': 'unknown', 'url?': 'unknown' }).array()

type RawHistoryEntry = typeof rawHistoryEntry.infer

/** Entries read between turns of the event loop: rare enough to cost nothing, often enough to stop within milliseconds. */
const YIELD_EVERY = 2000

// oxlint-disable-next-line typescript/promise-function-async
function yieldToEventLoop(): Promise<void> {
	// oxlint-disable-next-line eslint/no-promise-executor-return, eslint/no-undef, typescript/strict-void-return
	return new Promise((resolve) => setImmediate(resolve))
}

/** What Takeout puts before a watched video's title in English; other languages have their own words. */
const WATCHED = 'Watched '

/**
 * `history/watch-history.json`. Only YouTube (not YouTube Music) watches of videos that still have
 * a link are kept; ads, community posts and removed videos have none.
 */
export async function parseWatchHistory(
	stream: ReadableStream<Uint8Array>,
	signal?: AbortSignal,
): Promise<Parsed<ParsedHistoryEntry>> {
	const items: ParsedHistoryEntry[] = []
	let total = 0
	let prefix: string | null = null

	try {
		for await (const entry of jsonArrayElements(stream)) {
			/*
			 * A client that left is no reason to finish reading what can be hundreds of megabytes. An
			 * in-memory stream never lets the event loop run, so the abort (a timer, a closed socket)
			 * would only be seen at the end: every so often the loop gets a turn, then the signal is read.
			 */
			if (total % YIELD_EVERY === 0) {
				await yieldToEventLoop()
			}

			signal?.throwIfAborted()
			total += 1
			const raw = rawHistoryEntry(entry)
			const parsed = raw instanceof type.errors ? null : parseHistoryEntry(raw)

			if (parsed) {
				items.push(parsed.entry)
				prefix ??= parsed.prefix
			}
		}
	} catch (error) {
		if (error instanceof JsonArrayError) {
			throw new TakeoutFormatError(
				error.reason === 'not-an-array'
					? 'Not a watch history file: expected a list of entries'
					: 'Not valid JSON. Export watch history in the JSON format, not HTML',
			)
		}

		throw error
	}

	for (const item of items) {
		// English first, so an English export reads as it always did; the words read off the data are for the rest.
		const cut = item.title?.startsWith(WATCHED) === true ? WATCHED : (prefix ?? WATCHED)

		if (item.title?.startsWith(cut) === true) {
			item.title = item.title.slice(cut.length) || null
		}
	}

	return { items, skipped: total - items.length }
}

/**
 * The entry, its title still as Takeout wrote it: what was done, in the account's language, then the
 * video's title. A video that is gone since (deleted, private) has its own URL in the title's place,
 * so its entry has no title and shows the words to cut from every other one (`prefix`).
 */
function parseHistoryEntry(
	entry: RawHistoryEntry,
): { entry: ParsedHistoryEntry; prefix: string | null } | null {
	// oxlint-disable-next-line typescript/no-unnecessary-condition, typescript/strict-boolean-expressions, anti-slop/no-runtime-typeof
	if (!entry || typeof entry !== 'object' || entry.header !== 'YouTube') {
		return null
	}

	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	if (typeof entry.titleUrl !== 'string' || typeof entry.time !== 'string') {
		return null
	}

	const videoId = watchUrlVideoId(entry.titleUrl)
	const watchedAt = Date.parse(entry.time)

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!videoId || Number.isNaN(watchedAt)) {
		return null
	}

	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	const title = typeof entry.title === 'string' ? entry.title : ''
	const gone = isGone(title, entry.titleUrl)
	const channels = historyChannels(entry.subtitles)
	const channel = channels instanceof type.errors ? undefined : channels.at(0)

	const channelId =
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp, anti-slop/no-runtime-typeof
		typeof channel?.url === 'string' ? /\/channel\/([\w-]+)/.exec(channel.url)?.[1] : undefined

	return {
		entry: {
			videoId,
			watchedAt,
			title: title && !gone ? title : null,
			channelId: isChannelId(channelId) ? channelId : null,
			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			channelTitle: typeof channel?.name === 'string' ? channel.name : null,
		},
		prefix: gone ? wordsBefore(title, entry.titleUrl) : null,
	}
}

/** A video that is gone since is titled with its own URL, after the words every title begins with. English first, so an English export reads as it always did. */
function isGone(title: string, url: string): boolean {
	return title.startsWith(WATCHED) ? title === WATCHED + url : title.endsWith(url)
}

/** The words before the URL in such a title, when they are not the English ones. */
function wordsBefore(title: string, url: string): string | null {
	return title.startsWith(WATCHED) ? null : title.slice(0, -url.length) || null
}

function watchUrlVideoId(url: string): string | null {
	try {
		const { hostname, searchParams } = new URL(url)

		if (hostname !== 'www.youtube.com' && hostname !== 'youtube.com') {
			return null
		}

		const id = searchParams.get('v')

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		return id && isVideoId(id) ? id : null
	} catch {
		return null
	}
}
