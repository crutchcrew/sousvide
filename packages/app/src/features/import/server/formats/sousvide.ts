import { type } from 'arktype'

import { BACKUP_VERSION } from '#/lib/sousvide-backup'
import { PLAYLIST_PRIVACY } from '#/server/db/schema/library'

import type { ImportedPlaylist, ImportedVideo } from '../playlist'
import {
	takeoutInvariant,
	type Parsed,
	type ParsedHistoryEntry,
	type ParsedPlaylistVideo,
	type ParsedSubscription,
	type ParsedVideo,
} from '../takeout'
import {
	channelId,
	record,
	rows,
	text,
	timestamp,
	videoId,
	type ExportField,
	type JsonRecord,
	type ParsedExport,
	type ParsedRatedVideo,
} from './common'

const durationSeconds = type('number > 0')

// The player saves fractions of a second.
const playedSeconds = type('number >= 0')

const privacy = type.enumerated(...PLAYLIST_PRIVACY)

/** The rows `read` accepts; it answers null for one that can't be used, which counts as skipped. */
function list<T>(value: ExportField, read: (row: JsonRecord) => T | null): Parsed<T> {
	const source = rows(value)
	const items = source.map((row) => read(record(row))).filter((item) => item !== null)

	return { items, skipped: source.length - items.length }
}

function channel(row: JsonRecord): ParsedSubscription | null {
	const id = channelId(row.channelId)

	return id === null
		? null
		: {
				channelId: id,
				title: text(row.title) || id,
				createdAt: timestamp(row.createdAt) ?? undefined,
			}
}

function video(row: JsonRecord): ParsedVideo | null {
	const id = videoId(row.videoId)

	return id === null
		? null
		: {
				videoId: id,
				title: text(row.title) || null,
				channelId: channelId(row.channelId),
				channelTitle: text(row.channelTitle) || null,
				duration: durationSeconds.allows(row.duration) ? row.duration : null,
			}
}

function ratedVideo(row: JsonRecord): ParsedRatedVideo | null {
	const entry = video(row)

	return entry && { ...entry, ratedAt: timestamp(row.ratedAt) ?? undefined }
}

function hiddenVideo(row: JsonRecord): ParsedPlaylistVideo | null {
	const entry = video(row)
	const addedAt = timestamp(row.createdAt)

	return entry && addedAt !== null ? { ...entry, addedAt } : null
}

function playlistVideo(row: JsonRecord): ParsedPlaylistVideo | null {
	const entry = video(row)
	const addedAt = timestamp(row.addedAt)

	return entry && addedAt !== null ? { ...entry, addedAt } : null
}

function likedVideo(row: JsonRecord): ImportedVideo | null {
	const entry = playlistVideo(row)

	return entry && { ...entry, ratedAt: timestamp(row.ratedAt) ?? undefined }
}

function watch(row: JsonRecord): ParsedHistoryEntry | null {
	const entry = video(row)
	const watchedAt = timestamp(row.watchedAt)

	return entry && watchedAt !== null
		? {
				...entry,
				watchedAt,
				progress: playedSeconds.allows(row.progress) ? row.progress : null,
				progressAt: timestamp(row.progressAt) ?? undefined,
			}
		: null
}

function playlists(value: ExportField): Parsed<ImportedPlaylist> {
	let skipped = 0

	const parsed = list(value, (row): ImportedPlaylist | null => {
		const title = text(row.title)

		if (title.trim() === '' || !Array.isArray(row.videos)) {
			return null
		}

		const videos = list(row.videos, playlistVideo)
		skipped += videos.skipped

		return {
			title,
			kind: null,
			videos: videos.items,
			description: text(row.description),
			// Anything unreadable stays private rather than being shared.
			privacy: privacy.allows(row.privacy) ? row.privacy : 'private',
			createdAt: timestamp(row.createdAt) ?? undefined,
			updatedAt: timestamp(row.updatedAt) ?? undefined,
		}
	})

	return { items: parsed.items, skipped: parsed.skipped + skipped }
}

/** The app's own backup (`features/export`). */
export function parseSousvide(source: JsonRecord): ParsedExport {
	takeoutInvariant(
		source.version === BACKUP_VERSION,
		`Unsupported sousvide backup version. This server reads version ${BACKUP_VERSION}; a newer backup needs a newer sousvide.`,
	)

	return {
		format: 'sousvide',
		subscriptions: list(source.subscriptions, channel),
		playlists: playlists(source.playlists),
		history: list(source.history, watch),
		watchLater: list(source.watchLater, playlistVideo),
		liked: list(source.liked, likedVideo),
		dislikes: list(source.dislikes, ratedVideo),
		hiddenChannels: list(source.hiddenChannels, channel),
		hiddenVideos: list(source.hiddenVideos, hiddenVideo),
	}
}
