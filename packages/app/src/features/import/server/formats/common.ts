import { type } from 'arktype'

import {
	TakeoutFormatError,
	type Parsed,
	type ParsedHistoryEntry,
	type ParsedPlaylist,
	type ParsedSubscription,
} from '../takeout'

/** A ZIP that holds no `newpipe.db`, so it is not a NewPipe export. A damaged archive or database is a different error. */
export class MissingNewPipeDatabaseError extends TakeoutFormatError {
	public override name = 'MissingNewPipeDatabaseError'
}

export interface ParsedExport {
	format: string
	subscriptions: Parsed<ParsedSubscription>
	playlists: Parsed<ParsedPlaylist>
	history: Parsed<ParsedHistoryEntry>
}

export function emptyExport(format: string): ParsedExport {
	return {
		format,
		subscriptions: { items: [], skipped: 0 },
		playlists: { items: [], skipped: 0 },
		history: { items: [], skipped: 0 },
	}
}

// Each field remains unknown until the format parser validates it.
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- untrusted export fields are validated individually
type ExportRecord = Record<string, unknown>

const object = type({ '[string]': 'unknown' })

const string = type('string')

const number = type('number')

const array = type('unknown[]')

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates untrusted export fields at the parser boundary
export function record(value: unknown): ExportRecord {
	return object.allows(value) ? value : {}
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates untrusted export fields at the parser boundary
export function text(value: unknown): string {
	return string.allows(value) ? value : ''
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates untrusted export fields at the parser boundary
export function rows(value: unknown): unknown[] {
	return array.allows(value) ? value : []
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates untrusted export fields at the parser boundary
export function timestamp(value: unknown): number | null {
	const time = number.allows(value) ? value : Date.parse(text(value))

	return Number.isFinite(time) && time >= 0 && time <= 8.64e15 ? time : null
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates untrusted export fields at the parser boundary
export function channelId(value: unknown): string | null {
	const id = text(value)

	return /^UC[A-Za-z0-9_-]{22}$/u.test(id) ? id : null
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates untrusted export fields at the parser boundary
export function videoId(value: unknown): string | null {
	const id = text(value)

	return /^[A-Za-z0-9_-]{11}$/u.test(id) ? id : null
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates untrusted export fields at the parser boundary
export function urlId(value: unknown, kind: 'channel' | 'video'): string | null {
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
