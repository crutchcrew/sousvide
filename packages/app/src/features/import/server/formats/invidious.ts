import {
	channelId,
	emptyExport,
	historyEntry,
	record,
	rows,
	text,
	videoId,
	type ParsedExport,
} from './common'

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- validates raw export rows
export function parseInvidious(value: unknown, now = Date.now()): ParsedExport {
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

	for (const [index, row] of rows(source.watch_history).entries()) {
		const id = videoId(row)

		if (id === null) {
			result.history.skipped += 1
		} else {
			result.history.items.push(historyEntry(id, now - index * 1000))
		}
	}

	for (const row of rows(source.playlists)) {
		const playlist = record(row)
		const title = text(playlist.title).trim()

		if (!title || !Array.isArray(playlist.videos)) {
			result.playlists.skipped += 1
		} else {
			const videos = rows(playlist.videos).flatMap((entry, index) => {
				const id = videoId(entry)

				if (id === null) {
					result.playlists.skipped += 1
				}

				return id === null ? [] : [{ videoId: id, addedAt: now + index }]
			})

			result.playlists.items.push({ title, kind: null, videos })
		}
	}

	return result
}
