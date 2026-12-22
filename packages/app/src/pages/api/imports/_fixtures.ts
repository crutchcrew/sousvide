import { file } from 'bun'
import { Database } from 'bun:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { APIContext } from 'astro'
import { and, count, eq, isNull } from 'drizzle-orm'
import { strToU8, zipSync } from 'fflate'

import type { ParsedUpload } from '#/features/import/server/file'
import type { ImportEvent } from '#/lib/imports'
import { db } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylists,
} from '#/server/db/schema/library'
import type { usersTable } from '#/server/db/schema/users'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'
import { userRowFactory } from '#tests/factories/user'
import { tempEntries, tempModes } from '#tests/helpers/temp'

import { POST } from './[kind]'
import { POST as preview } from './preview'

/** What the upload directories in the system temp directory are named after. */
const UPLOAD_PREFIX = 'sousvide-import-'

export const channelId = `UC${'a'.repeat(22)}`

export const otherChannelId = `UC${'b'.repeat(22)}`

/* An Invidious export with all three kinds of data in it. */
export const INVIDIOUS = JSON.stringify({
	subscriptions: [channelId, otherChannelId],
	playlists: [{ title: 'Import fixture', videos: ['abcdefghijk', 'bcdefghijkl'] }],
	watch_history: ['lmnopqrstuv', 'mnopqrstuvw', 'bad'],
})

export const ROOT = 'Takeout/YouTube and YouTube Music'

export const TAKEOUT = zipSync({
	[`${ROOT}/subscriptions/subscriptions.csv`]: strToU8(
		`Channel ID,Channel URL,Channel title\n${channelId},u,One\n`,
	),
	[`${ROOT}/playlists/Cooking-videos.csv`]: strToU8(
		'Video ID,Playlist video creation timestamp\nabcdefghijk,2026-10-01T10:00:00+00:00\n',
	),
})

export interface Call {
	handler: typeof POST
	path: string
	body: BodyInit
	user: APIContext['locals']['user']
	kind?: string
	signal?: AbortSignal
	headers?: HeadersInit
}

export async function call({
	handler,
	path,
	body,
	user,
	kind,
	signal,
	headers,
}: Call): Promise<Response> {
	// oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion -- the endpoints use only the members provided here
	const context = {
		request: new Request(`http://localhost${path}`, { method: 'POST', body, signal, headers }),
		params: kind === undefined ? {} : { kind },
		locals: { user },
	} as unknown as APIContext

	const response = await handler(context)

	return response
}

export async function ask(body: BodyInit, user: APIContext['locals']['user']): Promise<Response> {
	const response = await call({ handler: preview, path: '/api/imports/preview', body, user })

	return response
}

export interface Confirm {
	body: BodyInit
	user: APIContext['locals']['user']
	/** The `types` query, comma separated; empty sends none. */
	types: string
	signal?: AbortSignal
}

export async function confirm({ body, user, types, signal }: Confirm): Promise<Response> {
	const response = await call({
		handler: POST,
		path: `/api/imports/auto${types === '' ? '' : `?types=${types}`}`,
		kind: 'auto',
		body,
		user,
		signal,
	})

	return response
}

export async function newUser(): Promise<typeof usersTable.$inferSelect> {
	const user = await userRowFactory
		.transient({ db })
		.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

	db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

	return user
}

/** Everything an import can write, for one user and for the shared channel and video tables. */
export function library(
	userId: string,
): Record<'subscriptions' | 'playlists' | 'history' | 'channels' | 'videos', number> {
	const [subscriptions] = db
		.select({ total: count() })
		.from(subscriptionsTable)
		.where(eq(subscriptionsTable.userId, userId))
		.all()

	const [playlists] = db
		.select({ total: count() })
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId), isNull(playlistsTable.kind)))
		.all()

	const [history] = db
		.select({ total: count() })
		.from(playlistVideosTable)
		.innerJoin(playlistsTable, eq(playlistsTable.id, playlistVideosTable.playlistId))
		.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.kind, 'history')))
		.all()

	const [channels] = db.select({ total: count() }).from(channelsTable).all()
	const [videos] = db.select({ total: count() }).from(videosTable).all()

	return {
		subscriptions: subscriptions.total,
		playlists: playlists.total,
		history: history.total,
		channels: channels.total,
		videos: videos.total,
	}
}

export async function events(response: Response): Promise<ImportEvent[]> {
	const text = await response.text()

	return text
		.trim()
		.split('\n')
		.map((line) => {
			// SAFETY: the endpoint under test emits ImportEvent JSON.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion
			const event = JSON.parse(line) as ImportEvent

			return event
		})
}

/** A real NewPipe database: one subscription, one watched video and one playlist. */
export async function newPipeDatabase(): Promise<Uint8Array> {
	const path = join(tmpdir(), `sousvide-newpipe-fixture-${crypto.randomUUID()}.db`)
	const database = new Database(path)

	try {
		database.run(
			'CREATE TABLE subscriptions (service_id INTEGER, url TEXT, name TEXT); CREATE TABLE streams (uid INTEGER, service_id INTEGER, url TEXT, title TEXT); CREATE TABLE stream_history (stream_id INTEGER, access_date INTEGER); CREATE TABLE playlists (uid INTEGER, name TEXT); CREATE TABLE playlist_stream_join (playlist_id INTEGER, stream_id INTEGER, join_index INTEGER)',
		)
		database.run('INSERT INTO subscriptions VALUES (0, ?, ?)', [
			`https://www.youtube.com/channel/${channelId}`,
			'Channel',
		])
		database.run(
			"INSERT INTO streams VALUES (1, 0, 'https://www.youtube.com/watch?v=abcdefghijk', 'Video')",
		)
		database.run('INSERT INTO stream_history VALUES (1, 123456)')
		database.run("INSERT INTO playlists VALUES (1, 'Saved')")
		database.run('INSERT INTO playlist_stream_join VALUES (1, 1, 0)')
		database.close()

		return await file(path).bytes()
	} finally {
		await file(path)
			.delete()
			.catch(() => null)
	}
}

/** The temporary upload directories an import leaves behind in the system temp directory right now. */
export function leftoverUploads(): string[] {
	return tempEntries(UPLOAD_PREFIX)
}

/** What each upload in the temp directory and not in `before` lets others do: see `tempModes`. */
export function uploadModes(before: string[]): Record<string, string>[] {
	return tempModes(UPLOAD_PREFIX, before)
}

/**
 * A request body that sends `first`, calls `during` once the server pulls for more, then sends
 * `rest`: what the server holds of an upload can be looked at while it is still being written.
 */
export function pausedBody(
	first: string,
	rest: string,
	during: () => void,
): ReadableStream<Uint8Array> {
	let pulls = 0

	return new ReadableStream<Uint8Array>({
		pull(controller) {
			pulls += 1

			if (pulls === 1) {
				controller.enqueue(strToU8(first))
			} else {
				during()
				controller.enqueue(strToU8(rest))
				controller.close()
			}
		},
	})
}

/** What reading an empty export gives, for tests that replace the read. */
export const EMPTY_UPLOAD: ParsedUpload = {
	format: 'OPML',
	subscriptions: { items: [], skipped: 0 },
	playlists: { items: [], skipped: 0 },
	history: { items: [], skipped: 0 },
	errors: [],
}
