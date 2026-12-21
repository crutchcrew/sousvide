import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'
import { and, asc, count, desc, eq, gt, lt, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'

import { cursorKind, decodeCursor, encodeCursor, type CursorKind } from '#/server/cursor'
import { db as defaultDb } from '#/server/db'
import { playlistVideosTable, systemPlaylistId } from '#/server/db/schema/library'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import type { PlaylistVideoRow } from '#/server/library'
import type { User } from '#/server/user'

/* Videos per page of a playlist in both APIs; the same page size as upstream's playlist route. */
export const PLAYLIST_PAGE_SIZE = 100

/** Rows per page of the history page. */
export const HISTORY_PAGE_SIZE = 50

/* Invidious history takes `max_results` up to this; no other caller asks for more than a page. */
const MAX_LIMIT = 1000

/*
 * The cursor of a page of a library playlist, on the pages and in the native API: the rank of the
 * last entry of the page before. Ranks are unique within a playlist, so the keyset is exact, and
 * a rank means nothing in another playlist, so the kind names the playlist.
 */
const rankSchema = type({ rank: 'string > 0' })

function entriesCursor(playlistId: string): CursorKind<typeof rankSchema> {
	return cursorKind(`playlist-entries:${playlistId}`, rankSchema)
}

export interface PlaylistEntriesOptions {
	/**
	 * Keyset: list the entries below the last of the page before, whose `nextCursor` this is.
	 * Anything else is 400 `INVALID_CURSOR`.
	 */
	cursor?: string
	/** Skip this many entries instead, for the Invidious `page` and `index`. */
	offset?: number
	/** Entries to list (default `PLAYLIST_PAGE_SIZE`). */
	limit?: number
	/**
	 * `'rank'` (default) is the playlist order; `'addedAt'` is most recently added first, which
	 * a manual reorder never changes. `'addedAt'` reads the `playlist_videos_added_at` index and
	 * takes neither a cursor nor a `query`.
	 */
	order?: 'rank' | 'addedAt'
	/**
	 * Attach this account's history progress to each entry, nulled unless it saves positions; null
	 * is a guest, who has none. Omit it to read the entry's own column, as the history page does.
	 */
	viewer?: User | null
	/**
	 * Keep only entries whose video or channel title contains every whitespace-separated word.
	 * The caller trims and validates it (see `parseHistoryQuery`). SQLite's `LIKE` folds ASCII
	 * case only (no ICU), so non-ASCII letters match case-sensitively.
	 */
	query?: string
}

export interface PlaylistEntries {
	entries: PlaylistVideoRow[]
	/** The `cursor` of the next page; null on the last one. */
	nextCursor: string | null
}

/** Escape `\`, `%` and `_` so a word matches literally in `LIKE … ESCAPE '\'`. */
function escapeLike(word: string): string {
	return word.replaceAll(/[\\%_]/gu, String.raw`\$&`)
}

/*
 * The most recently added entries of a playlist, keys first: the subquery reads only the
 * `playlist_videos_added_at` range it returns, so the joins run once per entry listed. One query
 * with the joins would let SQLite pick its plan for the whole join, and with `ANALYZE` statistics
 * and a small limit it chose the primary key and sorted every entry of the playlist.
 */
function recentEntries(
	db: Db,
	playlistId: string,
	{ limit, offset }: { limit: number; offset: number },
) {
	return db
		.select({
			videoId: playlistVideosTable.videoId,
			rank: playlistVideosTable.rank,
			indexId: playlistVideosTable.indexId,
			addedAt: playlistVideosTable.addedAt,
			progress: playlistVideosTable.progress,
		})
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(
			desc(playlistVideosTable.addedAt),
			asc(playlistVideosTable.rank),
			asc(playlistVideosTable.videoId),
		)
		.limit(limit)
		.offset(offset)
		.as('recent')
}

/** Where the entries are read from: the table, or the keys `recentEntries` picked. */
type EntrySource = typeof playlistVideosTable | ReturnType<typeof recentEntries>

/*
 * Progress is the entry's own column without a viewer, else a primary-key probe into the viewer's
 * history, which a guest's empty id matches nothing in.
 */
function entrySelect(db: Db, viewer?: User | null, entries: EntrySource = playlistVideosTable) {
	const history = alias(playlistVideosTable, 'history')
	const historyId = viewer ? systemPlaylistId(viewer.id, 'history') : ''

	const probe = and(eq(history.playlistId, historyId), eq(history.videoId, entries.videoId))

	return (
		db
			.select({
				videoId: entries.videoId,
				rank: entries.rank,
				indexId: entries.indexId,
				addedAt: entries.addedAt,
				progress: sql<
					number | null
				>`${viewer === undefined ? entries.progress : history.progress}`.mapWith(Number),
				title: videosTable.title,
				channelId: videosTable.channelId,
				channelTitle: channelsTable.title,
				duration: videosTable.duration,
				views: videosTable.views,
				type: videosTable.type,
				publishedAt: videosTable.publishedAt,
				scheduledAt: videosTable.scheduledAt,
				startedAt: videosTable.startedAt,
				membersOnly: videosTable.membersOnly,
				unavailable: videosTable.unavailable,
				updatedAt: videosTable.updatedAt,
			})
			.from(entries)
			// The foreign key guarantees the video, so its not-null columns stay not-null.
			.innerJoin(videosTable, eq(videosTable.id, entries.videoId))
			.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
			.leftJoin(history, probe)
	)
}

/** The rows of `recentEntries`, joined, in its order: the outer query keeps it without a sort. */
function listRecentRows(
	db: Db,
	playlistId: string,
	{ limit, offset, viewer }: { limit: number; offset: number; viewer?: User | null },
) {
	const recent = recentEntries(db, playlistId, { limit, offset })

	return entrySelect(db, viewer, recent)
		.orderBy(desc(recent.addedAt), asc(recent.rank), asc(recent.videoId))
		.all()
}

/**
 * The rows of a page in playlist order. The `playlist_videos_rank` index `(playlistId, rank)` serves
 * it without a sort (`videoId` only orders ranks that tie, which no writer produces), and a filter
 * runs over that index range, so a cursor from a filtered page continues the filtered list.
 */
function listRankRows(
	db: Db,
	playlistId: string,
	{
		after,
		words,
		limit,
		offset,
		viewer,
	}: { after: string | null; words: string[]; limit: number; offset: number; viewer?: User | null },
) {
	return entrySelect(db, viewer)
		.where(
			and(
				eq(playlistVideosTable.playlistId, playlistId),
				after === null ? undefined : gt(playlistVideosTable.rank, after),
				...words.map((word) => {
					const pattern = `%${escapeLike(word)}%`

					return or(
						sql`${videosTable.title} LIKE ${pattern} ESCAPE '\\'`,
						sql`${channelsTable.title} LIKE ${pattern} ESCAPE '\\'`,
					)
				}),
			),
		)
		.orderBy(asc(playlistVideosTable.rank), asc(playlistVideosTable.videoId))
		.limit(limit)
		.offset(offset)
		.all()
}

/** Whether `viewer`'s progress may be shown: a guest's is already null, an account's unless it saves positions. */
function tracksProgress(viewer?: User | null): boolean {
	return !viewer || (viewer.preferences.watchHistory && viewer.preferences.savePlayerPosition)
}

/**
 * One page of a library playlist, top first: the loader of the playlist and history pages and of
 * both APIs, in playlist order (`listRankRows`) or most recently added first (`listRecentRows`).
 */
export function listPlaylistEntries(
	playlistId: string,
	{
		cursor,
		offset = 0,
		limit = PLAYLIST_PAGE_SIZE,
		order = 'rank',
		viewer,
		query = '',
	}: PlaylistEntriesOptions = {},
	db: Db = defaultDb,
): PlaylistEntries {
	invariant(
		cursor === undefined || order === 'rank',
		'A cursor is a rank and only pages the rank order',
	)

	const after = cursor === undefined ? null : decodeCursor(entriesCursor(playlistId), cursor).rank
	const words = query.split(/\s+/u).filter(Boolean)
	const size = Math.min(Math.max(limit, 0), MAX_LIMIT)

	invariant(words.length === 0 || order === 'rank', 'A query only filters the rank order')

	// The rank order reads one entry past the page to tell whether a next one follows.
	const rows =
		order === 'addedAt'
			? listRecentRows(db, playlistId, { limit: size, offset, viewer })
			: listRankRows(db, playlistId, { after, words, limit: size + 1, offset, viewer })

	const entries = rows.slice(0, size)
	// The last entry of a full page that has more after it; only the rank order pages.
	const more = rows.length > size && order === 'rank' ? entries.at(-1) : undefined

	return {
		// The rows are this call's own, so a viewer who doesn't save positions has them cleared in place.
		entries: tracksProgress(viewer)
			? entries
			: entries.map((entry) => Object.assign(entry, { progress: null })),
		nextCursor:
			more === undefined ? null : encodeCursor(entriesCursor(playlistId), { rank: more.rank }),
	}
}

/** One entry of a playlist, as `listPlaylistEntries` lists it; null when the video is not in it. */
export function readPlaylistEntry(
	playlistId: string,
	videoId: string,
	{ viewer, db = defaultDb }: Pick<PlaylistEntriesOptions, 'viewer'> & { db?: Db } = {},
): PlaylistVideoRow | null {
	const entry = entrySelect(db, viewer)
		.where(
			and(eq(playlistVideosTable.playlistId, playlistId), eq(playlistVideosTable.videoId, videoId)),
		)
		.get()

	if (entry === undefined) {
		return null
	}

	return tracksProgress(viewer) ? entry : { ...entry, progress: null }
}

/** The 0-based place of a rank in its playlist, for the Invidious `index`: the entries above it, counted on the index. */
export function entryIndex(playlistId: string, rank: string, db: Db = defaultDb): number {
	const row = db
		.select({ above: count() })
		.from(playlistVideosTable)
		.where(and(eq(playlistVideosTable.playlistId, playlistId), lt(playlistVideosTable.rank, rank)))
		.get()

	return row?.above ?? 0
}

/**
 * The video of the entry with an Invidious `indexId`, on the `playlist_videos_index_id` index; null
 * when no entry of the playlist has it.
 */
export function entryVideoId(
	playlistId: string,
	indexId: string,
	db: Db = defaultDb,
): string | null {
	const row = db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.where(
			and(eq(playlistVideosTable.playlistId, playlistId), eq(playlistVideosTable.indexId, indexId)),
		)
		.get()

	return row?.videoId ?? null
}
