import { type } from 'arktype'

import { isVideoId } from '#/lib/video-query'

import {
	takeoutInvariant,
	type Parsed,
	type ParsedHistoryEntry,
	type ParsedPlaylist,
	type ParsedPlaylistVideo,
	type ParsedSubscription,
} from '../takeout'
import {
	channelId,
	historyEntry,
	record,
	rows,
	text,
	type ExportField,
	type JsonRecord,
	type ParsedExport,
} from './common'

// Unix seconds that still fit a JavaScript Date once converted to milliseconds.
const unixSeconds = type('0 <= number.integer <= 8640000000000')

const durationSeconds = type('number.integer > 0')

const viewCount = type('number.integer >= 0')

const savedPosition = type(['number.integer >= 0', 'number.integer >= 0', unixSeconds])

function milliseconds(value: ExportField): number | null {
	return unixSeconds.allows(value) ? value * 1000 : null
}

function channels(value: ExportField): Parsed<ParsedSubscription> {
	const items: ParsedSubscription[] = []
	let skipped = 0

	for (const [id, entry] of Object.entries(record(value))) {
		if (channelId(id) === null) {
			skipped += 1
			continue
		}

		// Subscriptions carry a name and date. Blocked channels map straight to a name.
		const channel = record(entry)
		const title = text(channel.name).trim() || text(entry).trim() || id

		items.push({ channelId: id, title, createdAt: milliseconds(channel.at) ?? undefined })
	}

	return { items, skipped }
}

function metadata(video: JsonRecord) {
	return {
		title: text(video.title).trim() || null,
		channelId: channelId(video.authorId),
		channelTitle: text(video.author).trim() || null,
		duration: durationSeconds.allows(video.len) ? video.len : null,
		views: viewCount.allows(video.views) ? video.views : null,
	}
}

function history(source: JsonRecord): Parsed<ParsedHistoryEntry> {
	const byId = new Map<string, ParsedHistoryEntry>()
	let skipped = 0

	for (const row of rows(source.hist)) {
		const video = record(row)
		const id = text(video.id)
		const watchedAt = milliseconds(video.at)

		if (!isVideoId(id) || watchedAt === null) {
			skipped += 1
		} else if (watchedAt > (byId.get(id)?.watchedAt ?? -1)) {
			byId.set(id, { videoId: id, watchedAt, ...metadata(video) })
		}
	}

	// TubeHaus trims positions and history independently, so either can outlive the other.
	for (const [id, tuple] of Object.entries(record(source.pos))) {
		if (!isVideoId(id) || !savedPosition.allows(tuple)) {
			skipped += 1
			continue
		}

		const [played, duration, saved] = tuple
		const savedAt = saved * 1000
		const entry = byId.get(id) ?? historyEntry(id, savedAt)
		// "Mark watched" without a known duration writes [1, 1, savedAt].
		const marker = played === 1 && duration === 1

		// The player knows the length even when the history metadata is stale.
		entry.playerDuration = !marker && duration > 0 ? duration : undefined
		entry.progress = marker ? null : played
		entry.progressAt = savedAt
		byId.set(id, entry)
	}

	return { items: [...byId.values()], skipped }
}

/** These lists carry an order but no per-video dates. Count back from the last update. */
function videos(value: ExportField, updated: number): Parsed<ParsedPlaylistVideo> {
	const items: ParsedPlaylistVideo[] = []
	let skipped = 0

	for (const [index, row] of rows(value).entries()) {
		const video = record(row)
		const id = text(video.id)

		if (isVideoId(id)) {
			items.push({ videoId: id, addedAt: updated - index, ...metadata(video) })
		} else {
			skipped += 1
		}
	}

	return { items, skipped }
}

function playlists(value: ExportField, exported: number): Parsed<ParsedPlaylist> {
	const items: ParsedPlaylist[] = []
	let skipped = 0

	for (const row of Object.values(record(value))) {
		const playlist = record(row)
		const title = text(playlist.title).trim()

		if (!title || !Array.isArray(playlist.items)) {
			skipped += 1
			continue
		}

		const list = videos(playlist.items, milliseconds(playlist.updated) ?? exported)

		skipped += list.skipped
		items.push({ title, kind: null, videos: list.items })
	}

	return { items, skipped }
}

/** TubeHaus v2.10.0, server/parts/import_export.py (ytlib_export), including browser libraries. */
export function parseTubeHaus(source: JsonRecord, now: number): ParsedExport {
	takeoutInvariant(
		source.version === 1,
		'Unsupported TubeHaus backup version. Choose a version 1 backup.',
	)

	const exported = milliseconds(source.exported) ?? now
	const dislikes = rows(source.dislikes)

	const disliked = dislikes
		.map((id) => ({ videoId: text(id) }))
		.filter((row) => isVideoId(row.videoId))

	return {
		format: 'TubeHaus',
		subscriptions: channels(source.subs),
		history: history(source),
		playlists: playlists(source.playlists, exported),
		watchLater: videos(source.wl, exported),
		liked: videos(source.likes, exported),
		dislikes: { items: disliked, skipped: dislikes.length - disliked.length },
		hiddenChannels: channels(source.blocked),
	}
}
