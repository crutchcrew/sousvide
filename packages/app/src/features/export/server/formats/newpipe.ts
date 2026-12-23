import { Database, type SQLQueryBindings } from 'bun:sqlite'
import { open, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import { chunks } from '#/server/db/chunks'
import { createPrivateFile, withPrivateTempDir } from '#/server/temp'

import { readHistory, readSubscriptions, type LibraryVideo, type LibraryWatch } from '../library'
import { plainPlaylists } from '../plain-playlists'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'
import { zipParts } from '../zip'
import { NEWPIPE_SCHEMA } from './newpipe-schema'
import { channelUrl, YOUTUBE_SERVICE } from './newpipe-subscriptions'

/** Rows written at a time, so a large library never holds up other requests for long. */
const BATCH = 1000

/** Bytes of the database read at a time. */
const READ = 65_536

/** What NewPipe itself writes for a duration it hasn't loaded; it then does when the video plays. */
const UNKNOWN_DURATION = -1

/** NewPipe finds a video by this exact URL. */
function videoUrl(videoId: string): string {
	return `https://www.youtube.com/watch?v=${videoId}`
}

/**
 * Where playback stopped, in milliseconds, or null for nothing to save. An entry without a position
 * counts as watched here (`isWatched`); in NewPipe that is a position at the end. One at 0 is written
 * too, or our own import would take the video for watched.
 */
function position({ progress, duration }: LibraryWatch): number | null {
	const end = duration === null || duration <= 0 ? null : duration
	const seconds = progress === null ? end : Math.min(progress, end ?? Infinity)

	return seconds === null ? null : Math.round(seconds * 1000)
}

/** Writes pages of rows, each in a transaction of its own, and lets other requests run in between. */
async function writePages<T>(
	database: Database,
	pages: Iterable<T[]>,
	write: (row: T) => void,
): Promise<void> {
	const writePage = database.transaction((page: T[]) => {
		for (const row of page) {
			write(row)
		}
	})

	for (const page of pages) {
		writePage(page)
		// oxlint-disable-next-line eslint/no-await-in-loop -- the point is to wait between pages
		await yieldToEventLoop()
	}
}

/** Returns a function that adds a video unless an earlier list had it: all of them share one row. */
function streamWriter(database: Database): (video: LibraryVideo) => void {
	const insert = database.query<null, SQLQueryBindings[]>(
		`INSERT INTO streams (service_id, url, title, stream_type, duration, uploader, uploader_url, thumbnail_url)
		VALUES (${YOUTUBE_SERVICE}, ?, ?, 'VIDEO_STREAM', ?, ?, ?, ?)
		ON CONFLICT (service_id, url) DO NOTHING`,
	)

	return ({ videoId, title, duration, channelId, channelTitle }) => {
		insert.run(
			videoUrl(videoId),
			title ?? '',
			duration ?? UNKNOWN_DURATION,
			channelTitle ?? '',
			channelId === null ? null : channelUrl(channelId),
			`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
		)
	}
}

async function writeSubscriptions(database: Database, userId: string): Promise<void> {
	const insert = database.query<null, SQLQueryBindings[]>(
		`INSERT INTO subscriptions (service_id, url, name, notification_mode)
		VALUES (${YOUTUBE_SERVICE}, ?, ?, 0)`,
	)

	await writePages(database, chunks(readSubscriptions(userId), BATCH), ({ channelId, title }) => {
		insert.run(channelUrl(channelId), title)
	})
}

/** NewPipe keeps the last watch and the number of them; we only know there was one. */
async function writeHistory(database: Database, userId: string): Promise<void> {
	const addStream = streamWriter(database)

	const insertWatch = database.query<null, SQLQueryBindings[]>(
		`INSERT INTO stream_history (stream_id, access_date, repeat_count)
		SELECT uid, ?, 1 FROM streams WHERE service_id = ${YOUTUBE_SERVICE} AND url = ?`,
	)

	const insertPosition = database.query<null, SQLQueryBindings[]>(
		`INSERT INTO stream_state (stream_id, progress_time)
		SELECT uid, ? FROM streams WHERE service_id = ${YOUTUBE_SERVICE} AND url = ?`,
	)

	await writePages(database, readHistory(userId), (watch) => {
		const url = videoUrl(watch.videoId)
		const progress = position(watch)

		addStream(watch)
		insertWatch.run(watch.watchedAt.getTime(), url)

		if (progress !== null) {
			insertPosition.run(progress, url)
		}
	})
}

async function writePlaylists(database: Database, request: ExportRequest): Promise<void> {
	const addStream = streamWriter(database)

	const insertVideo = database.query<null, SQLQueryBindings[]>(
		`INSERT INTO playlist_stream_join (playlist_id, stream_id, join_index)
		SELECT ?, uid, ? FROM streams WHERE service_id = ${YOUTUBE_SERVICE} AND url = ?`,
	)

	// The picture is the first video's, or -1 for none.
	const insertPlaylist = database.query<null, SQLQueryBindings[]>(
		`INSERT INTO playlists (uid, name, is_thumbnail_permanent, thumbnail_stream_id, display_index)
		VALUES (?1, ?2, 0, coalesce(
			(SELECT stream_id FROM playlist_stream_join WHERE playlist_id = ?1 AND join_index = 0), -1
		), ?1 - 1)`,
	)

	let written = 0

	for (const { title, videos } of plainPlaylists(request)) {
		const playlistId = written + 1
		const entries = videos.map((video, index) => ({ video, index }))

		// oxlint-disable-next-line eslint/no-await-in-loop -- one playlist is in memory at a time
		await writePages(database, chunks(entries, BATCH), ({ video, index }) => {
			addStream(video)
			insertVideo.run(playlistId, index, videoUrl(video.videoId))
		})

		insertPlaylist.run(playlistId, title)
		written = playlistId
	}
}

async function writeDatabase(path: string, request: ExportRequest): Promise<void> {
	const database = new Database(path)

	try {
		// A file that fails is thrown away, so it needs neither a journal on disk nor syncing.
		database.run('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF')
		database.run(NEWPIPE_SCHEMA)

		if (request.sections.has('subscriptions')) {
			await writeSubscriptions(database, request.userId)
		}

		if (request.sections.has('history')) {
			await writeHistory(database, request.userId)
		}

		await writePlaylists(database, request)
	} finally {
		database.close()
	}
}

async function* contentOf(handle: FileHandle): AsyncGenerator<Uint8Array, undefined> {
	for (;;) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- a part is read when the client takes it
		const { bytesRead, buffer } = await handle.read(new Uint8Array(READ), 0, READ, null)

		if (bytesRead === 0) {
			return
		}

		yield buffer.subarray(0, bytesRead)
	}
}

/**
 * SQLite needs a file to write to, so the database is made in a temporary directory before the first
 * byte is sent. The directory is gone when the sending starts: only the open handle keeps the data,
 * and the system frees it when that closes, also if the server is killed halfway.
 */
async function* zippedDatabase(request: ExportRequest): AsyncGenerator<Uint8Array, undefined> {
	const handle = await withPrivateTempDir('sousvide-export-', async (dir) => {
		const path = join(dir, 'newpipe.db')
		await createPrivateFile(path)
		await writeDatabase(path, request)

		return open(path)
	})

	try {
		yield* zipParts([{ name: 'newpipe', suffix: '.db', content: contentOf(handle) }], request.now)
	} finally {
		await handle.close()
	}
}

/**
 * The user's library as a NewPipe data export. It has no settings: NewPipe would replace the user's
 * own with them.
 */
export function writeNewPipe(request: ExportRequest): ExportFile {
	return {
		stream: streamParts(zippedDatabase(request)),
		fileName: `newpipe-export-${fileDate(request.now)}.zip`,
		contentType: 'application/zip',
	}
}
