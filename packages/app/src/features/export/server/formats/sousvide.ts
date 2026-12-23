import type { ImportSection } from '#/lib/imports'
import { BACKUP_FORMAT, BACKUP_VERSION } from '#/lib/sousvide-backup'

import { jsonArray, jsonRows } from '../json'
import {
	readDislikes,
	readHiddenChannels,
	readHiddenVideos,
	readHistory,
	readLiked,
	readPlaylists,
	readSubscriptions,
	readWatchLater,
} from '../library'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'

function* playlists(userId: string): Generator<string, undefined> {
	yield '['

	let separator = '\n'

	for (const { videos, ...head } of readPlaylists(userId)) {
		yield `${separator}${JSON.stringify(head).slice(0, -1)},"videos":`
		yield* jsonRows(videos)
		yield '}'
		separator = ',\n'
	}

	yield ']'
}

interface List {
	/** Also the list's name in the file. */
	section: ImportSection
	json: (userId: string) => Iterable<string>
}

/** The lists in the order of the file. */
const LISTS: List[] = [
	{ section: 'subscriptions', json: (userId) => jsonRows(readSubscriptions(userId)) },
	{ section: 'playlists', json: playlists },
	{ section: 'watchLater', json: (userId) => jsonRows(readWatchLater(userId)) },
	{ section: 'liked', json: (userId) => jsonRows(readLiked(userId)) },
	{ section: 'dislikes', json: (userId) => jsonRows(readDislikes(userId)) },
	{ section: 'history', json: (userId) => jsonArray(readHistory(userId)) },
	{ section: 'hiddenChannels', json: (userId) => jsonRows(readHiddenChannels(userId)) },
	{ section: 'hiddenVideos', json: (userId) => jsonRows(readHiddenVideos(userId)) },
]

/** The file in pieces, each read from the database when it is asked for. A section left out has no list. */
function* backupParts({ userId, sections, now }: ExportRequest): Generator<string, undefined> {
	const head = JSON.stringify({
		format: BACKUP_FORMAT,
		version: BACKUP_VERSION,
		exportedAt: now,
	})

	yield head.slice(0, -1)

	for (const { section, json } of LISTS) {
		if (sections.has(section)) {
			yield `,\n"${section}":`
			yield* json(userId)
		}
	}

	yield '}\n'
}

/** The user's library as a sousvide backup, which `features/import` reads back. */
export function writeSousvide(request: ExportRequest): ExportFile {
	return {
		stream: streamParts(backupParts(request)),
		fileName: `sousvide-backup-${fileDate(request.now)}.json`,
		contentType: 'application/json',
	}
}
