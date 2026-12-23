import { Database } from 'bun:sqlite'

import { strToU8, zipSync } from 'fflate'

/** The playlists of an export: the video ids by title. */
export type Playlists = Record<string, string[]>

/** An Invidious export. Its playlists say they are public, which must not open a shared one to them. */
export function invidious(playlists: Playlists): Uint8Array {
	return strToU8(
		JSON.stringify({
			playlists: Object.entries(playlists).map(([title, videos]) => ({
				title,
				privacy: 'Public',
				videos,
			})),
		}),
	)
}

/** The Invidious file TubeHaus reads and writes: no preferences, and every playlist private. */
export function tubeHausInvidious(playlists: Playlists): Uint8Array {
	return strToU8(
		JSON.stringify({
			subscriptions: [],
			preferences: {},
			playlists: Object.entries(playlists).map(([title, videos]) => ({
				title,
				description: '',
				privacy: 'Private',
				videos,
			})),
		}),
	)
}

export function tubeHausBackup(playlists: Playlists): Uint8Array {
	const entries = Object.entries(playlists).map(
		([title, videoIds], index) =>
			[
				`list${index}`,
				{ title, updated: 1_700_000_000, items: videoIds.map((id) => ({ id })) },
			] as const,
	)

	return strToU8(
		JSON.stringify({
			format: 'tubehaus-backup',
			version: 1,
			playlists: Object.fromEntries(entries),
		}),
	)
}

/** FreeTube's `playlists.db`: one JSON document a line. */
export function freeTube(playlists: Playlists): Uint8Array {
	const lines = Object.entries(playlists).map(([playlistName, videoIds]) =>
		JSON.stringify({
			playlistName,
			videos: videoIds.map((videoId) => ({ videoId, timeAdded: 1000 })),
		}),
	)

	return strToU8(lines.join('\n'))
}

export function takeout(playlists: Playlists): Uint8Array {
	const files = Object.entries(playlists).map(
		([title, videoIds]) =>
			[
				`Takeout/YouTube and YouTube Music/playlists/${title}-videos.csv`,
				strToU8(
					[
						'Video ID,Playlist video creation timestamp',
						...videoIds.map((id) => `${id},2026-10-01T10:00:00Z`),
					].join('\n'),
				),
			] as const,
	)

	return zipSync(Object.fromEntries(files))
}

/** A NewPipe database, its rows written in reverse to show `join_index` decides. */
export function newPipe(playlists: Playlists): Uint8Array {
	const database = new Database(':memory:')

	try {
		database.run(
			'CREATE TABLE subscriptions (service_id INTEGER, url TEXT, name TEXT); CREATE TABLE streams (uid INTEGER, service_id INTEGER, url TEXT, title TEXT); CREATE TABLE stream_history (stream_id INTEGER, access_date INTEGER); CREATE TABLE playlists (uid INTEGER, name TEXT); CREATE TABLE playlist_stream_join (playlist_id INTEGER, stream_id INTEGER, join_index INTEGER)',
		)

		let streams = 0

		for (const [list, [title, videoIds]] of Object.entries(playlists).entries()) {
			database.run('INSERT INTO playlists VALUES (?, ?)', [list + 1, title])

			for (const [index, id] of videoIds.entries()) {
				database.run('INSERT INTO streams VALUES (?, 0, ?, NULL)', [
					streams + index + 1,
					`https://www.youtube.com/watch?v=${id}`,
				])
			}

			for (const [index] of [...videoIds.entries()].toReversed()) {
				database.run('INSERT INTO playlist_stream_join VALUES (?, ?, ?)', [
					list + 1,
					streams + index + 1,
					index,
				])
			}

			streams += videoIds.length
		}

		return database.serialize()
	} finally {
		database.close()
	}
}
