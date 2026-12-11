import { file, write } from 'bun'
import { Database } from 'bun:sqlite'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { TakeoutFormatError } from '../takeout'
import {
	emptyExport,
	historyEntry,
	record,
	rows,
	text,
	timestamp,
	urlId,
	type ExportField,
	type JsonRecord,
	type ParsedExport,
	type SqliteCell,
	type SqliteRow,
} from './common'

export function parseNewPipeSubscriptions(value: ExportField): ParsedExport {
	return subscriptionExport(rows(record(value).subscriptions).map((entry) => record(entry)))
}

/** Subscriptions from the JSON export's entries or the database's `subscriptions` rows; both share the column names. */
function subscriptionExport(entries: (JsonRecord | SqliteRow)[]): ParsedExport {
	const result = emptyExport('NewPipe')

	for (const row of entries) {
		const id = row.service_id === 0 ? urlId(row.url, 'channel') : null

		if (id === null) {
			result.subscriptions.skipped += 1
		} else {
			result.subscriptions.items.push({ channelId: id, title: text(row.name) || id })
		}
	}

	return result
}

/** Schema: TeamNewPipe/NewPipe database/{subscription,stream,history,playlist} entities.
 * access_date uses Converters.offsetDateTimeToTimestamp (epoch milliseconds).
 */
// oxlint-disable-next-line eslint/max-statements -- fixed schema queries and resource cleanup share one lifetime
export async function parseNewPipeDatabase(
	bytes: Uint8Array,
	now = Date.now(),
): Promise<ParsedExport> {
	const tempPath = path.join(tmpdir(), `sousvide-newpipe-${crypto.randomUUID()}.db`)
	let database: Database | null = null

	try {
		await write(tempPath, bytes, { mode: 0o600 })
		database = new Database(tempPath, { readonly: true })

		const subscriptions = database
			.query<SqliteRow, []>('SELECT service_id, url, name FROM subscriptions')
			.all()

		const result = subscriptionExport(subscriptions)

		const history = database
			.query<SqliteRow, []>(
				'SELECT s.service_id, s.url, s.title, h.access_date FROM stream_history h JOIN streams s ON s.uid = h.stream_id',
			)
			.all()

		for (const row of history) {
			const id = row.service_id === 0 ? urlId(row.url, 'video') : null
			const time = timestamp(row.access_date)

			if (id !== null && time !== null) {
				result.history.items.push(historyEntry(id, time, text(row.title) || null))
			} else {
				result.history.skipped += 1
			}
		}

		const playlists = database
			.query<SqliteRow, []>('SELECT uid, name FROM playlists ORDER BY uid')
			.all()

		const streams = database
			.query<SqliteRow, []>(
				'SELECT j.playlist_id, j.join_index, s.service_id, s.url FROM playlist_stream_join j JOIN streams s ON s.uid = j.stream_id ORDER BY j.playlist_id, j.join_index',
			)
			.all()

		const byPlaylist = new Map<SqliteCell | undefined, SqliteRow[]>()

		for (const stream of streams) {
			const group = byPlaylist.get(stream.playlist_id) ?? []
			group.push(stream)
			byPlaylist.set(stream.playlist_id, group)
		}

		for (const row of playlists) {
			const title = text(row.name).trim()

			if (title) {
				const videos = (byPlaylist.get(row.uid) ?? []).flatMap((stream, index) => {
					const id = stream.service_id === 0 ? urlId(stream.url, 'video') : null

					if (id === null) {
						result.playlists.skipped += 1
					}

					return id === null ? [] : [{ videoId: id, addedAt: now + index }]
				})

				result.playlists.items.push({ title, kind: null, videos })
			} else {
				result.playlists.skipped += 1
			}
		}

		return result
	} catch {
		throw new TakeoutFormatError('Invalid or unsupported NewPipe database export')
	} finally {
		database?.close()

		if (await file(tempPath).exists()) {
			await file(tempPath).delete()
		}
	}
}
