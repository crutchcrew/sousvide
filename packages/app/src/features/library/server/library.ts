// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { and, asc, eq, gt, inArray, ne, sql } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import { chunks, SQLITE_VAR_LIMIT } from '#/server/db/chunks'
import { playlistsTable, playlistVideosTable, systemPlaylistId } from '#/server/db/schema/library'
import { videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import { HttpError } from '#/server/http'
import type { PlaylistVideoRow } from '#/server/library'
import { rankAtTop, rankBetween, rankSequence } from '#/server/playlist-rank'
import type { User } from '#/server/user'
import { getVideoInfo } from '#/server/video'
import { isPlaylistId } from '#/server/youtube'

import {
	isSystemPlaylistAlias,
	playlistAlias,
	readPlaylistHead,
	titleTaken,
	type PlaylistHead,
	type Privacy,
} from './playlist'
import { readPlaylistEntry } from './playlist-entries'
import {
	listYoutubePlaylistVideoIds,
	PlaylistNotFoundError,
	type YoutubePlaylistDeps,
} from './youtube-playlist'

/*
 * Every write to a playlist is one command here. A command resolves
 * the id it is given, checks ownership and the playlist rules, and writes; the native routes, the
 * Invidious routes and the page POSTs only parse input, call it and serialize what it returns.
 */

/** Longest title and description of a playlist, in characters. */
export const PLAYLIST_TITLE_MAX_LENGTH = 150

export const PLAYLIST_DESCRIPTION_MAX_LENGTH = 500

/** Most videos a copy takes from a YouTube playlist. */
const MAX_COPY_VIDEOS = 5000

// ---------------------------------------------------------------------------
// Rows: the writers the commands, the rating and the watch page share
// ---------------------------------------------------------------------------

/**
 * Add a video at the top of a playlist. If the video is already in the playlist, this is a no-op
 * (no duplicate, and it stays where it is). The `videoCount` trigger fires only for new rows.
 * Returns whether the video was added: the insert says so itself, so no read stands before it.
 */
export function addToPlaylist(playlistId: string, videoId: string, db: Db = defaultDb): boolean {
	return db.transaction(
		(tx) => {
			const added = tx
				.insert(playlistVideosTable)
				.values({ playlistId, videoId, rank: rankAtTop(playlistId, tx), addedAt: new Date() })
				.onConflictDoNothing()
				.returning({ videoId: playlistVideosTable.videoId })
				.all()

			return added.length > 0
		},
		{ behavior: 'immediate' },
	)
}

/** Remove a video from a playlist. No-op when not present. */
export function removeFromPlaylist(playlistId: string, videoId: string, db: Db = defaultDb): void {
	db.delete(playlistVideosTable)
		.where(
			and(eq(playlistVideosTable.playlistId, playlistId), eq(playlistVideosTable.videoId, videoId)),
		)
		.run()
}

/**
 * Record a watch for the history playlist.
 *
 * - No-op when `user.preferences.watchHistory` is false.
 * - De-duplicates: watching again moves the row to the top with a new `rank` and sets `addedAt`
 *   to now. The `videoCount` trigger only fires for new rows, so the count never drifts on
 *   re-watches.
 * - Returns whether this was the first watch, the one that put the video in history. An upsert
 *   can't tell an insert from an update, so the insert goes first and says whether it took.
 */
export function recordWatch(user: User, videoId: string, db: Db = defaultDb): boolean {
	if (!user.preferences.watchHistory) {
		return false
	}

	const playlistId = systemPlaylistId(user.id, 'history')

	return db.transaction(
		(tx) => {
			const top = { rank: rankAtTop(playlistId, tx), addedAt: new Date() }

			const added = tx
				.insert(playlistVideosTable)
				.values({ playlistId, videoId, ...top })
				.onConflictDoNothing()
				.returning({ videoId: playlistVideosTable.videoId })
				.all()

			if (added.length > 0) {
				return true
			}

			tx.update(playlistVideosTable)
				.set(top)
				.where(
					and(
						eq(playlistVideosTable.playlistId, playlistId),
						eq(playlistVideosTable.videoId, videoId),
					),
				)
				.run()

			return false
		},
		{ behavior: 'immediate' },
	)
}

/**
 * Mark a video as watched: upserts the history row, moves it to the top like `recordWatch`, and
 * sets `progress` to the video's duration so `isWatched` holds. The progress is null when
 * positions aren't saved (any history row counts as watched then) or the duration is unknown
 * (live). Needs the `videos` row, which the caller creates first; returns whether a row was
 * written, so false also covers watch history being off or an unknown video.
 */
export function markWatched(user: User, videoId: string, db: Db = defaultDb): boolean {
	if (!user.preferences.watchHistory) {
		return false
	}

	const playlistId = systemPlaylistId(user.id, 'history')
	const progress = user.preferences.savePlayerPosition ? sql`v.duration` : sql`NULL`

	return db.transaction(
		(tx) => {
			const { changes } = tx.run(sql`
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt, progress)
			SELECT ${playlistId}, v.id, ${rankAtTop(playlistId, tx)}, ${Date.now()}, ${progress}
			FROM videos v
			WHERE v.id = ${videoId}
			ON CONFLICT (playlistId, videoId) DO UPDATE SET
				rank = excluded.rank,
				addedAt = excluded.addedAt,
				progress = excluded.progress
		`)

			return changes > 0
		},
		{ behavior: 'immediate' },
	)
}

/**
 * Save watch progress. The heartbeat of a video already in history is one statement that updates
 * only `progress` (`rank` and `addedAt` stay where `recordWatch` put them). The first heartbeat
 * of a known, non-live video that isn't there yet creates the row at the top, which needs the
 * top key and so a transaction. Unknown videos are not stubbed: the caller creates the `videos`
 * row before the first heartbeat. Returns whether a row was written.
 */
// oxlint-disable-next-line eslint/max-params
export function saveProgress(
	user: User,
	videoId: string,
	seconds: number,
	db: Db = defaultDb,
): boolean {
	if (!user.preferences.watchHistory || !user.preferences.savePlayerPosition) {
		return false
	}

	invariant(Number.isFinite(seconds) && seconds >= 0, 'Invalid watch progress')

	const playlistId = systemPlaylistId(user.id, 'history')

	const updated = db.run(sql`
		UPDATE playlist_videos
		SET progress = min(${seconds}, coalesce(v.duration, ${seconds}))
		FROM videos v
		WHERE playlist_videos.playlistId = ${playlistId}
			AND playlist_videos.videoId = ${videoId}
			AND v.id = playlist_videos.videoId
			AND v.type NOT IN ('livestream', 'station')
	`)

	if (updated.changes > 0) {
		return true
	}

	return db.transaction(
		(tx) => {
			const { changes } = tx.run(sql`
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt, progress)
			SELECT ${playlistId}, v.id, ${rankAtTop(playlistId, tx)}, ${Date.now()}, min(${seconds}, coalesce(v.duration, ${seconds}))
			FROM videos v
			WHERE v.id = ${videoId} AND v.type NOT IN ('livestream', 'station')
			ON CONFLICT (playlistId, videoId) DO UPDATE SET progress = excluded.progress
		`)

			return changes > 0
		},
		{ behavior: 'immediate' },
	)
}

// ---------------------------------------------------------------------------
// Membership
// ---------------------------------------------------------------------------

/**
 * Return the subset of `videoIds` that are in `playlistId`.
 *
 * Handles 0 ids (returns an empty set) and large lists (chunks at 500 to stay
 * within SQLite's SQLITE_MAX_VARIABLE_NUMBER default of 999).
 */
export async function hasVideos(
	playlistId: string,
	videoIds: string[],
	db: Db = defaultDb,
): Promise<Set<string>> {
	if (videoIds.length === 0) {
		return new Set()
	}

	const result = new Set<string>()

	for (const chunk of chunks(videoIds, SQLITE_VAR_LIMIT)) {
		// oxlint-disable-next-line eslint/no-await-in-loop
		const rows = await db
			.select({ videoId: playlistVideosTable.videoId })
			.from(playlistVideosTable)
			.where(
				and(
					eq(playlistVideosTable.playlistId, playlistId),
					inArray(playlistVideosTable.videoId, chunk),
				),
			)

		for (const row of rows) {
			result.add(row.videoId)
		}
	}

	return result
}

/**
 * Check whether a video is in a specific playlist.
 * Single primary-key probe.
 */
export async function isVideoInPlaylist(
	playlistId: string,
	videoId: string,
	db: Db = defaultDb,
): Promise<boolean> {
	const row = db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.where(
			and(eq(playlistVideosTable.playlistId, playlistId), eq(playlistVideosTable.videoId, videoId)),
		)
		.get()

	return row !== undefined
}

/**
 * The ids of the user's playlists that contain the video, as `GET /api/playlists` answers them:
 * `WL`, `LL` and `HL` for the system ones, the full id otherwise. One query: the user's few
 * playlist rows through the `(userId, title)` index, then a primary-key probe into each.
 */
export function playlistsContaining(userId: string, videoId: string, db: Db = defaultDb): string[] {
	return db
		.select({ id: playlistsTable.id, userId: playlistsTable.userId, kind: playlistsTable.kind })
		.from(playlistsTable)
		.innerJoin(
			playlistVideosTable,
			and(
				eq(playlistVideosTable.playlistId, playlistsTable.id),
				eq(playlistVideosTable.videoId, videoId),
			),
		)
		.where(eq(playlistsTable.userId, userId))
		.orderBy(playlistsTable.createdAt)
		.all()
		.map((row) => playlistAlias(row, userId))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/**
 * The playlist an id names for this caller. `WL`, `LL` and `HL` are the caller's own system
 * playlists and need a signed-in caller (401). Every other id is read as it is, so a raw
 * `WL<userId>` is the caller's only when the user id is theirs.
 *
 * A missing playlist and someone else's private one are the same 404, so nobody learns that a
 * private playlist exists; system playlists are always private. `write` also asks for ownership:
 * 403 for a public or unlisted playlist of another user, which the caller may see but not change.
 */
export function resolvePlaylist(
	user: User | null,
	id: string,
	{ write, db = defaultDb }: { write: boolean; db?: Db },
): PlaylistHead {
	let playlistId = id

	if (isSystemPlaylistAlias(id)) {
		if (user === null) {
			throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue')
		}

		playlistId = id + user.id
	}

	const head = readPlaylistHead(playlistId, db)
	const owned = head !== null && user !== null && head.userId === user.id

	if (head === null || (!owned && head.privacy === 'private')) {
		throw new HttpError(404, 'PLAYLIST_NOT_FOUND', 'Playlist does not exist.')
	}

	if (write && !owned) {
		throw new HttpError(403, 'FORBIDDEN', 'Invalid user')
	}

	return head
}

/** A playlist a user made: system playlists keep their title, description and privacy, and can't be deleted. */
function assertCustom(head: PlaylistHead): void {
	if (head.kind !== null) {
		throw new HttpError(403, 'SYSTEM_PLAYLIST', 'A system playlist cannot be changed or deleted')
	}
}

function playlistTitle(value: string): string {
	const title = value.trim()

	if (title === '') {
		throw new HttpError(400, 'INVALID_TITLE', 'Title is required')
	}

	if (title.length > PLAYLIST_TITLE_MAX_LENGTH) {
		throw new HttpError(400, 'INVALID_TITLE', 'Title too long')
	}

	return title
}

function playlistDescription(value: string): string {
	if (value.length > PLAYLIST_DESCRIPTION_MAX_LENGTH) {
		throw new HttpError(400, 'INVALID_DESCRIPTION', 'Description too long')
	}

	return value
}

/** Titles are unique per user (R13): the Takeout import merges into the playlist with the same title. */
function assertTitleFree(
	userId: string,
	title: string,
	options: { exceptId?: string; db: Db },
): void {
	if (titleTaken(userId, title, options)) {
		throw new HttpError(409, 'PLAYLIST_TITLE_TAKEN', 'A playlist with this title already exists.')
	}
}

/** `title`, or `title (2)`, `title (3)` and so on: the first the user doesn't have yet. */
function freeTitle(userId: string, title: string, db: Db): string {
	let candidate = title

	for (let copy = 2; titleTaken(userId, candidate, { db }); copy += 1) {
		const suffix = ` (${copy})`

		candidate = title.slice(0, PLAYLIST_TITLE_MAX_LENGTH - suffix.length) + suffix
	}

	return candidate
}

/** The head of a playlist a command has just written. */
function writtenHead(id: string, db: Db): PlaylistHead {
	const head = readPlaylistHead(id, db)

	invariant(head, 'A playlist that was just written exists')

	return head
}

interface YoutubeSource {
	title: string
	videoIds: string[]
}

async function loadSource(source: string, deps: YoutubePlaylistDeps): Promise<YoutubeSource> {
	if (!isPlaylistId(source)) {
		throw new HttpError(400, 'INVALID_PLAYLIST_ID', 'Invalid playlist id')
	}

	let loaded: YoutubeSource

	try {
		loaded = await listYoutubePlaylistVideoIds(source, MAX_COPY_VIDEOS, deps)
	} catch (error) {
		if (error instanceof PlaylistNotFoundError) {
			throw new HttpError(404, 'PLAYLIST_NOT_FOUND', 'Playlist does not exist.')
		}

		invariant.error('[library] loading a playlist to copy failed:', error)

		throw new HttpError(502, 'UPSTREAM', 'YouTube did not answer for this playlist')
	}

	if (loaded.videoIds.length === 0) {
		throw new HttpError(422, 'EMPTY_PLAYLIST', 'The YouTube playlist has no copyable videos')
	}

	return { title: loaded.title.slice(0, PLAYLIST_TITLE_MAX_LENGTH), videoIds: loaded.videoIds }
}

export interface CreatePlaylistInput {
	/** Required unless `source` is given: a copy takes the YouTube playlist's title by default. */
	title?: string
	description?: string
	privacy?: Privacy
	/** A YouTube playlist id: the new playlist starts as a copy of its first 5000 videos, in order. */
	source?: string
}

/**
 * Create a playlist for the user, empty or as a copy of a YouTube playlist.
 *
 * A title the user already has is 409 `PLAYLIST_TITLE_TAKEN`. A copy that takes its title from
 * YouTube picks a free one instead (`Title (2)`), so copying the same playlist twice works. The
 * copy stores stub `videos` rows for the refresh job to fill in.
 */
export async function createPlaylist(
	user: User,
	input: CreatePlaylistInput,
	{ db = defaultDb, ...deps }: YoutubePlaylistDeps & { db?: Db } = {},
): Promise<PlaylistHead> {
	const description = playlistDescription(input.description ?? '')
	const given = input.title === undefined ? null : playlistTitle(input.title)

	if (given === null && input.source === undefined) {
		throw new HttpError(400, 'INVALID_TITLE', 'Title is required')
	}

	if (given !== null) {
		// Before the copy pages through YouTube, and again in the transaction that writes.
		assertTitleFree(user.id, given, { db })
	}

	const source = input.source === undefined ? null : await loadSource(input.source, deps)

	const id = db.transaction(
		(tx) => {
			const title = given ?? freeTitle(user.id, source?.title ?? '', tx)

			assertTitleFree(user.id, title, { db: tx })

			const now = new Date()

			const row = tx
				.insert(playlistsTable)
				.values({
					userId: user.id,
					title,
					description,
					privacy: input.privacy ?? 'private',
					createdAt: now,
					updatedAt: now,
				})
				.returning({ id: playlistsTable.id })
				.get()

			const videoIds = source?.videoIds ?? []

			for (const chunk of chunks(videoIds, SQLITE_VAR_LIMIT)) {
				tx.insert(videosTable)
					.values(chunk.map((videoId) => ({ id: videoId })))
					.onConflictDoNothing()
					.run()
			}

			// Source order: the keys ascend, and the first video gets the smallest, the top.
			const ranks = rankSequence(videoIds.length)

			for (const [index, videoId] of videoIds.entries()) {
				tx.insert(playlistVideosTable)
					.values({ playlistId: row.id, videoId, rank: ranks[index], addedAt: now })
					.onConflictDoNothing()
					.run()
			}

			return row.id
		},
		{ behavior: 'immediate' },
	)

	return writtenHead(id, db)
}

export interface PlaylistUpdate {
	playlistId: string
	title?: string
	description?: string
	privacy?: Privacy
}

/**
 * Change a playlist's title, description or privacy. 403 for a system playlist, 409 for a title
 * the user already has on another playlist.
 */
export function updatePlaylist(
	user: User,
	{ playlistId, ...updates }: PlaylistUpdate,
	db: Db = defaultDb,
): PlaylistHead {
	return db.transaction(
		(tx) => {
			const head = resolvePlaylist(user, playlistId, { write: true, db: tx })

			assertCustom(head)

			const set: Partial<Pick<PlaylistHead, 'title' | 'description' | 'privacy'>> = {}

			if (updates.title !== undefined) {
				set.title = playlistTitle(updates.title)
				assertTitleFree(user.id, set.title, { exceptId: head.id, db: tx })
			}

			if (updates.description !== undefined) {
				set.description = playlistDescription(updates.description)
			}

			if (updates.privacy !== undefined) {
				set.privacy = updates.privacy
			}

			if (Object.keys(set).length === 0) {
				return head
			}

			tx.update(playlistsTable).set(set).where(eq(playlistsTable.id, head.id)).run()

			return writtenHead(head.id, tx)
		},
		{ behavior: 'immediate' },
	)
}

/** Delete a playlist and its entries. 403 for a system playlist. */
export function deletePlaylist(user: User, id: string, db: Db = defaultDb): void {
	const head = resolvePlaylist(user, id, { write: true, db })

	assertCustom(head)
	db.delete(playlistsTable).where(eq(playlistsTable.id, head.id)).run()
}

/** The video a command writes, and the playlist it is in: an alias or a full id, as the caller gave it. */
export interface PlaylistVideo {
	playlistId: string
	videoId: string
}

/** What a write to a playlist's videos answers: the playlist it resolved to, for the caller's side effects. */
export interface PlaylistWrite {
	playlist: PlaylistHead
}

type FetchVideo = (videoId: string, options: { db: Db }) => Promise<object>

/** History only takes a watch while the user keeps one; every other playlist takes any video. */
function assertWritable(head: PlaylistHead, user: User): PlaylistHead {
	if (head.kind === 'history' && !user.preferences.watchHistory) {
		throw new HttpError(409, 'WATCH_HISTORY_OFF', 'Watch history is disabled in preferences.')
	}

	return head
}

/**
 * Add a video at the top of a playlist; a video already in it stays where it is. `added` says
 * whether this call put the video in the playlist, which a repeat (also a repeated watch) did not.
 *
 * The system playlists run their own commands (R4), so this and `PATCH /api/watch/:id` can't
 * drift: on `HL` it is `recordWatch`, which moves a repeat back to the top and needs the watch
 * history on (409 otherwise), and on `LL` the `liked_videos_*` triggers set the rating to 1,
 * exactly as `rateVideo` does. The caller invalidates the recommendation pool when
 * `playlist.kind` is `liked`: the feed feature owns the pool, and this feature may not import it.
 *
 * The video row is fetched first, best effort: a video YouTube won't give is still added when
 * the server already knows it, and is 404 `VIDEO_NOT_FOUND` otherwise.
 */
export async function addVideo(
	user: User,
	{ playlistId, videoId }: PlaylistVideo,
	{ db = defaultDb, fetchVideo = getVideoInfo }: { db?: Db; fetchVideo?: FetchVideo } = {},
): Promise<PlaylistWrite & { entry: PlaylistVideoRow; added: boolean }> {
	// Refuse before asking YouTube, and resolve again after the wait: the playlist may be gone by then.
	assertWritable(resolvePlaylist(user, playlistId, { write: true, db }), user)

	try {
		await fetchVideo(videoId, { db })
	} catch {
		// The row check below decides: a video the server already stores can still be added.
	}

	const playlist = assertWritable(resolvePlaylist(user, playlistId, { write: true, db }), user)

	// The check and the insert share one write transaction: the engine's cache-prune runs in its own
	// process and may delete an unreferenced video between a check and a later insert, which would
	// then fail on the foreign key. Once the video is in a playlist it is referenced, so kept.
	const added = db.transaction(
		(tx) => {
			const known = tx
				.select({ id: videosTable.id })
				.from(videosTable)
				.where(eq(videosTable.id, videoId))
				.get()

			if (known === undefined) {
				throw new HttpError(404, 'VIDEO_NOT_FOUND', 'Video not found')
			}

			return playlist.kind === 'history'
				? recordWatch(user, videoId, tx)
				: addToPlaylist(playlist.id, videoId, tx)
		},
		{ behavior: 'immediate' },
	)

	const entry = readPlaylistEntry(playlist.id, videoId, { viewer: user, db })

	invariant(entry, 'A video that was just added is in the playlist')

	return { playlist, entry, added }
}

/**
 * Remove a video from a playlist; a video that is not in it is not an error. On `LL` the
 * `liked_videos_delete` trigger clears the like, so the caller invalidates the recommendation
 * pool as for `addVideo`.
 */
export function removeVideo(
	user: User,
	{ playlistId, videoId }: PlaylistVideo,
	db: Db = defaultDb,
): PlaylistWrite {
	const playlist = resolvePlaylist(user, playlistId, { write: true, db })

	removeFromPlaylist(playlist.id, videoId, db)

	return { playlist }
}

/**
 * Remove every video from a playlist. The delete triggers run per row, so `videoCount` reaches 0
 * and, on `LL`, every like is cleared.
 */
export function clearPlaylist(user: User, id: string, db: Db = defaultDb): PlaylistWrite {
	const playlist = resolvePlaylist(user, id, { write: true, db })

	db.delete(playlistVideosTable).where(eq(playlistVideosTable.playlistId, playlist.id)).run()

	return { playlist }
}

/**
 * Move a video to just below `after`, or to the top for null. The video takes a key between its
 * new neighbours: one row is written, and no other row is renumbered. 400 on `HL`, whose order is
 * when each video was watched; 404 when the video, or `after`, is not in the playlist.
 */
export function moveVideo(
	user: User,
	{ playlistId, videoId, after }: PlaylistVideo & { after: string | null },
	db: Db = defaultDb,
): PlaylistWrite & { entry: PlaylistVideoRow } {
	if (after === videoId) {
		throw new HttpError(400, 'INVALID_AFTER', 'A video cannot follow itself')
	}

	return db.transaction(
		(tx) => {
			const playlist = resolvePlaylist(user, playlistId, { write: true, db: tx })

			if (playlist.kind === 'history') {
				throw new HttpError(400, 'PLAYLIST_ORDER_FIXED', 'History is ordered by when you watched')
			}

			const above = after === null ? null : rankOf(playlist.id, after, tx)

			if (rankOf(playlist.id, videoId, tx) === null || (after !== null && above === null)) {
				throw new HttpError(
					404,
					'VIDEO_NOT_IN_PLAYLIST',
					'The playlist does not contain this video',
				)
			}

			// The entry below the new place: the first after `above` that is not the moved video itself.
			const below = tx
				.select({ rank: playlistVideosTable.rank })
				.from(playlistVideosTable)
				.where(
					and(
						eq(playlistVideosTable.playlistId, playlist.id),
						ne(playlistVideosTable.videoId, videoId),
						above === null ? undefined : gt(playlistVideosTable.rank, above),
					),
				)
				.orderBy(asc(playlistVideosTable.rank))
				.limit(1)
				.get()

			tx.update(playlistVideosTable)
				.set({ rank: rankBetween(above, below?.rank ?? null) })
				.where(
					and(
						eq(playlistVideosTable.playlistId, playlist.id),
						eq(playlistVideosTable.videoId, videoId),
					),
				)
				.run()

			const entry = readPlaylistEntry(playlist.id, videoId, { viewer: user, db: tx })

			invariant(entry, 'A video that was just moved is in the playlist')

			return { playlist, entry }
		},
		{ behavior: 'immediate' },
	)
}

/** The rank of a video in a playlist; null when it is not in it. A primary-key probe. */
function rankOf(playlistId: string, videoId: string, db: Db): string | null {
	const row = db
		.select({ rank: playlistVideosTable.rank })
		.from(playlistVideosTable)
		.where(
			and(eq(playlistVideosTable.playlistId, playlistId), eq(playlistVideosTable.videoId, videoId)),
		)
		.get()

	return row?.rank ?? null
}
