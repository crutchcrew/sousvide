import {
	channelId,
	emptyExport,
	historyEntry,
	jsonObject,
	record,
	rows,
	text,
	videoId,
	type ExportField,
	type JsonRecord,
	type ParsedExport,
} from './common'

/**
 * TubeHaus writes the same file with its history newest first and `preferences` empty. Invidious
 * appends each watch, so its own file ends with the newest, and it has the user's preferences.
 */
function isFromTubeHaus(source: JsonRecord): boolean {
	return jsonObject.allows(source.preferences) && Object.keys(source.preferences).length === 0
}

export function parseInvidious(value: ExportField, now = Date.now()): ParsedExport {
	const source = record(value)
	const result = emptyExport('Invidious')

	for (const row of rows(source.subscriptions)) {
		const id = channelId(row)

		if (id === null) {
			result.subscriptions.skipped += 1
		} else {
			result.subscriptions.items.push({ channelId: id, title: id })
		}
	}

	const history = rows(source.watch_history)
	const newestFirst = isFromTubeHaus(source)

	for (const [index, row] of history.entries()) {
		const id = videoId(row)

		if (id === null) {
			result.history.skipped += 1
		} else {
			const newer = newestFirst ? index : history.length - 1 - index
			result.history.items.push(historyEntry(id, now - newer * 1000))
		}
	}

	for (const row of rows(source.playlists)) {
		const playlist = record(row)
		const title = text(playlist.title).trim()

		if (!title || !Array.isArray(playlist.videos)) {
			result.playlists.skipped += 1
		} else {
			const videos = rows(playlist.videos).flatMap((entry) => {
				const id = videoId(entry)

				if (id === null) {
					result.playlists.skipped += 1
				}

				return id === null ? [] : [{ videoId: id, addedAt: now }]
			})

			result.playlists.items.push({ title, kind: null, videos })
		}
	}

	return result
}
