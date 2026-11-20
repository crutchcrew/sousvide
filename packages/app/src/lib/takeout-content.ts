/*
 * Recognizes the YouTube files of a Google Takeout by what they hold. Google translates folder
 * names, file names and CSV headers with the account's language, so none of them says what a file
 * is; channel and video ids, URLs and JSON keys stay as they are. Shared by the server, which reads
 * the archive, and the browser, which packs loose files into one.
 */

import { isVideoId } from './video-query'

export type TakeoutKind = 'subscriptions' | 'playlist' | 'history'

/** How much of a file is looked at: a CSV's first rows, or a few dozen history entries. */
export const SNIFF_BYTES = 16 * 1024

const CHANNEL_ID = /^UC[\w-]{22}$/u

const CHANNEL_URL = /^https?:\/\/(?:www\.)?youtube\.com\/channel\//u

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:/u

const WATCH_LINK = /"titleUrl"\s*:\s*"https?:\/\/(?:www\.)?youtube\.com\/watch\?/gu

const SEARCH_LINK = /"titleUrl"\s*:\s*"[^"]*\/results\?/gu

/**
 * A subscriptions row: a channel id, then that same channel's URL. The id alone is not enough: the
 * CSVs in `channels/` start with the account's own channel id.
 */
export function isSubscriptionRow([id = '', url = '']: readonly string[]): boolean {
	return CHANNEL_ID.test(id) && CHANNEL_URL.test(url) && url.endsWith(`/channel/${id}`)
}

/** A playlist row: a video id and when it was added, and nothing else. */
export function isPlaylistRow(cells: readonly string[]): boolean {
	const [id = '', added = ''] = cells

	return cells.length === 2 && isVideoId(id) && TIMESTAMP.test(added)
}

/** What a Takeout file is, from the start of its text; null when it is none of the three. */
export function takeoutKind(head: string): TakeoutKind | null {
	const text = head.replace(/^﻿/u, '').trimStart()

	/* Watch and search history are the same list of entries: what most of them link to tells them apart. */
	if (text.startsWith('[')) {
		const watches = text.match(WATCH_LINK)?.length ?? 0
		const searches = text.match(SEARCH_LINK)?.length ?? 0

		return watches > searches && text.includes('"time"') ? 'history' : null
	}

	// Ids, URLs and timestamps hold no commas or quotes, so the first row under the header splits plainly.
	const cells = (text.split(/\r?\n/u)[1] ?? '').split(',').map((cell) => cell.trim())

	if (isSubscriptionRow(cells)) {
		return 'subscriptions'
	}

	return isPlaylistRow(cells) ? 'playlist' : null
}
