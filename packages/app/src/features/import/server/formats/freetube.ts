import {
	channelId,
	emptyExport,
	historyEntry,
	record,
	rows,
	text,
	timestamp,
	videoId,
	type ExportField,
	type ParsedExport,
} from './common'

export function parseFreeTube(
	values: ExportField[],
	section: 'profiles' | 'playlists' | 'history',
	now = Date.now(),
): ParsedExport {
	const result = emptyExport('FreeTube')
	const records = values.map((value) => record(value))

	if (section === 'profiles') {
		const allChannels = records.find((row) => row.name === 'All Channels')
		const profiles = allChannels ? [allChannels] : records
		const seen = new Set<string>()

		for (const profile of profiles) {
			if (!Array.isArray(profile.subscriptions)) {
				result.subscriptions.skipped += 1
			}

			for (const value of rows(profile.subscriptions)) {
				const row = record(value)
				const id = channelId(row.id)

				if (id === null) {
					result.subscriptions.skipped += 1
				} else if (!seen.has(id)) {
					seen.add(id)
					result.subscriptions.items.push({ channelId: id, title: text(row.name) || id })
				}
			}
		}
	} else if (section === 'playlists') {
		for (const row of records) {
			const title = text(row.playlistName).trim()

			if (!title || !Array.isArray(row.videos)) {
				result.playlists.skipped += 1
			} else {
				const videos = rows(row.videos).flatMap((value) => {
					const video = record(value)
					const id = videoId(video.videoId)

					if (id === null) {
						result.playlists.skipped += 1
					}

					return id === null ? [] : [{ videoId: id, addedAt: timestamp(video.timeAdded) ?? now }]
				})

				result.playlists.items.push({ title, kind: null, videos })
			}
		}
	} else {
		for (const row of records) {
			const id = videoId(row.videoId)
			const time = timestamp(row.timeWatched)

			if (id !== null && time !== null) {
				result.history.items.push(historyEntry(id, time, text(row.title) || null))
			} else {
				result.history.skipped += 1
			}
		}
	}

	return result
}
