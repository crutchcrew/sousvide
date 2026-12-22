import { type } from 'arktype'

import type { JsonValue } from '#/lib/json'

import type { ImportedPlaylist, ImportedVideo } from '../playlist'
import {
	TakeoutFormatError,
	type Parsed,
	type ParsedHistoryEntry,
	type ParsedPlaylistVideo,
	type ParsedSubscription,
	type ParsedVideo,
} from '../takeout'

/** A ZIP that holds no `newpipe.db`, so it is not a NewPipe export. A damaged archive or database is a different error. */
export class MissingNewPipeDatabaseError extends TakeoutFormatError {
	public override name = 'MissingNewPipeDatabaseError'
}

export interface ParsedRatedVideo extends ParsedVideo {
	ratedAt?: number
}

export interface ParsedExport {
	format: string
	subscriptions: Parsed<ParsedSubscription>
	playlists: Parsed<ImportedPlaylist>
	history: Parsed<ParsedHistoryEntry>
	watchLater?: Parsed<ParsedPlaylistVideo>
	liked?: Parsed<ImportedVideo>
	dislikes?: Parsed<ParsedRatedVideo>
	hiddenChannels?: Parsed<ParsedSubscription>
	hiddenVideos?: Parsed<ParsedPlaylistVideo>
}

export function emptyExport(format: string): ParsedExport {
	return {
		format,
		subscriptions: { items: [], skipped: 0 },
		playlists: { items: [], skipped: 0 },
		history: { items: [], skipped: 0 },
	}
}

// Each field is checked by the helpers below as the format parser reads it; a missing one is `undefined`.
export type JsonRecord = Record<string, JsonValue | undefined>

/** A NewPipe database cell: what `bun:sqlite` returns for a column. */
export type SqliteCell = string | number | bigint | Uint8Array | null

/** A NewPipe database row, keyed by column name. */
export type SqliteRow = Record<string, SqliteCell>

/** A field a format parser reads: from a JSON or OPML document, or a database cell. A missing one is `undefined`. */
export type ExportField = JsonValue | JsonRecord | SqliteCell | undefined

const object = type('object')

/** A parsed document whose every value is JSON: what a parser hands over before its fields are read. */
export const jsonObject = type('object.json')

const string = type('string')

const number = type('number')

export function record(value: ExportField): JsonRecord {
	return object.allows(value) && !Array.isArray(value) && !(value instanceof Uint8Array)
		? value
		: {}
}

export function text(value: ExportField): string {
	return string.allows(value) ? value : ''
}

export function rows(value: ExportField): JsonValue[] {
	return Array.isArray(value) ? value : []
}

export function timestamp(value: ExportField): number | null {
	const time = number.allows(value) ? value : Date.parse(text(value))

	return Number.isFinite(time) && time >= 0 && time <= 8.64e15 ? time : null
}

export function channelId(value: ExportField): string | null {
	const id = text(value)

	return /^UC[A-Za-z0-9_-]{22}$/u.test(id) ? id : null
}

export function videoId(value: ExportField): string | null {
	const id = text(value)

	return /^[A-Za-z0-9_-]{11}$/u.test(id) ? id : null
}

export function urlId(value: ExportField, kind: 'channel' | 'video'): string | null {
	try {
		const url = new URL(text(value))

		if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)) {
			return null
		}

		return kind === 'channel'
			? channelId(
					url.pathname.startsWith('/channel/')
						? url.pathname.slice(9)
						: url.searchParams.get('channel_id'),
				)
			: videoId(url.hostname === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v'))
	} catch {
		return null
	}
}

export function historyEntry(
	id: string,
	watchedAt: number,
	title: string | null = null,
): ParsedHistoryEntry {
	return { videoId: id, watchedAt, title, channelId: null, channelTitle: null }
}
