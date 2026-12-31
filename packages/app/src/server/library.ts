// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { resumeAt } from '@sousvide/player/resume'
import { and, eq, sql } from 'drizzle-orm'

import type { Rating } from '#/lib/rating'
import type { VideoCardData } from '#/lib/video-card'
import { isWatched } from '#/lib/watch-progress'

import { db as defaultDb } from './db'
import { inIds } from './db/in-ids'
import { playlistVideosTable, systemPlaylistId } from './db/schema/library'
import { channelsTable, videosTable, type VideoType } from './db/schema/youtube'
import type { LibraryDb as Db } from './db/types'
import type { User } from './user'

// Read-only queries and shared writes used by more than one feature (player, feed, channel,
// policy) stay here. The library mutations and playlist management live in `library-feature.ts`.

/**
 * Minimal, source-neutral info to upsert a video and its channel stub. Callers map into it
 * (`video.ts` VideoInfo: `channelName` -> `channelTitle`, epoch-ms numbers -> `Date`; lockups and
 * RSS uploads likewise), so this module doesn't depend on any one YouTube response shape.
 */
export interface VideoInfo {
	id: string
	title: string
	channelId: string
	/**
	 * Used to create/refresh the channel stub row. Omit when the caller doesn't have a non-empty
	 * title for the channel (e.g. an RSS entry with no `<author><name>`) — the existing channel
	 * title (if any) is kept unchanged rather than being overwritten with an empty string.
	 */
	channelTitle?: string
	/**
	 * Omit (leave `undefined`) when the caller's source can't confirm the type with confidence,
	 * for example an RSS entry whose channel-streams cross-check failed this call — the existing
	 * DB value (if any) is kept unchanged rather than being downgraded to a guess.
	 */
	type?: VideoType
	duration?: number | null
	views?: number | null
	publishedAt?: Date | null
	/**
	 * Whether `publishedAt` is an exact timestamp (RSS `<published>`, the player). Default `true`:
	 * a provided value always overwrites. `false` marks an approximate date parsed from relative
	 * text like "3 days ago" (lockup fallback sources) — it only fills an empty column, so it can
	 * never clobber an already-known date, exact or approximate, and a later exact source still
	 * overwrites it.
	 */
	dateExact?: boolean
	scheduledAt?: Date | null
	startedAt?: Date | null
	membersOnly?: boolean
	/**
	 * Omit when the caller can't attest to availability (RSS/lockup sources list only videos that
	 * exist). Callers that know for certain — a successful full player fetch — pass `false` to heal
	 * a wrongly `unavailable` row; `video.ts`'s `markVideoUnavailable` sets `true` directly.
	 */
	unavailable?: boolean
	/**
	 * Omit when the caller can't tell. A channel's own listing passes `false`, since it holds only
	 * public videos; the player passes what it reports.
	 */
	unlisted?: boolean
}

export interface PlaylistVideoRow {
	videoId: string
	/** The sort key (`server/playlist-rank.ts`). No API document carries it. */
	rank: string
	/** The entry's own random id, which a move keeps: the Invidious `indexId`. */
	indexId: string
	addedAt: Date
	progress: number | null
	title: string | null
	/** YouTube's title, set only when `title` is the one DeArrow users voted for. */
	originalTitle?: string
	channelId: string | null
	channelTitle: string | null
	duration: number | null
	views: number | null
	type: VideoType
	publishedAt: Date | null
	scheduledAt: Date | null
	startedAt: Date | null
	membersOnly: boolean
	unavailable: boolean
	/** Null until the refresh job fills in the video's metadata (DATA-4). */
	updatedAt: Date | null
}

/** A backup can supply enough to show a title and progress while metadata is still queued. */
export function isStubRow(row: PlaylistVideoRow): boolean {
	return (
		row.updatedAt === null &&
		(row.duration === null || (row.title === null && row.progress === null))
	)
}

export interface VideoState {
	/** The user's local rating: like `1`, dislike `-1`, none `0`. */
	rating: Rating
	subscribed: boolean
	watchLater: boolean
	progress: number | null
	/** Where playback resumes (`resumeAt`); null to start over. */
	resumeAt: number | null
}

/** Longest history search text, in characters, after trimming. */
export const HISTORY_QUERY_MAX_LENGTH = 200

/**
 * Parse the `q` search text of a library playlist: the history page and `GET /api/playlists/:id`.
 *
 * - null / undefined / blank → `''` (no filter)
 * - Otherwise the trimmed text, unless it is longer than `HISTORY_QUERY_MAX_LENGTH` code points
 *   → null (invalid)
 *
 * Callers should return HTTP 400 when this returns null.
 */
export function parseHistoryQuery(param: string | null | undefined): string | null {
	const trimmed = (param ?? '').trim()

	return (trimmed.match(/./gsu)?.length ?? 0) > HISTORY_QUERY_MAX_LENGTH ? null : trimmed
}

/**
 * Upsert one video and its channel stub inside an already-open transaction.
 * Applies the station rule: `station` is never downgraded to `livestream`.
 * Exported so callers that need extra writes in the same transaction (e.g. `video.ts`'s
 * `persistVideoInfo`) don't have to open a second one.
 */
export function upsertVideoInTx(info: VideoInfo, tx: Db): void {
	// Channel stub: refresh the title when the caller has a non-empty one, so renames are
	// reflected; an unknown title (e.g. an RSS entry with no author name) leaves it unchanged
	// rather than overwriting a known title with the channel id or an empty string.
	const channelInsert = tx
		.insert(channelsTable)
		.values({ id: info.channelId, title: info.channelTitle ?? info.channelId })

	if (info.channelTitle === undefined) {
		channelInsert.onConflictDoNothing().run()
	} else {
		channelInsert
			.onConflictDoUpdate({ target: channelsTable.id, set: { title: info.channelTitle } })
			.run()
	}

	// Station rule: listing data can't tell a station from a livestream; keep 'station' once set.
	// `type` is only included in the insert when the caller supplied one — an omitted type falls
	// back to the column default on insert, and leaves the existing row's type untouched on conflict.
	tx.insert(videosTable)
		.values({
			id: info.id,
			channelId: info.channelId,
			title: info.title,
			// oxlint-disable-next-line anti-slop/no-conditional-empty-object-spread
			...(info.type === undefined ? {} : { type: info.type }),
			duration: info.duration ?? null,
			views: info.views ?? null,
			publishedAt: info.publishedAt ?? null,
			scheduledAt: info.scheduledAt ?? null,
			startedAt: info.startedAt ?? null,
			membersOnly: info.membersOnly ?? false,
			// oxlint-disable-next-line anti-slop/no-conditional-empty-object-spread
			...(info.unavailable === undefined ? {} : { unavailable: info.unavailable }),
			unlisted: info.unlisted ?? false,
			updatedAt: new Date(),
		})
		.onConflictDoUpdate({
			target: videosTable.id,
			set: {
				channelId: sql`excluded.channelId`,
				title: sql`excluded.title`,
				// Never overwrite 'station' with 'livestream': player data can't distinguish them.
				// Never overwrite 'short' with 'video': player data can never detect shorts.
				// An unconfirmed caller (info.type === undefined) leaves the existing type alone.
				type:
					info.type === undefined
						? sql`"videos"."type"`
						: sql`CASE WHEN "videos"."type" = 'station' AND excluded.type = 'livestream' THEN 'station' WHEN "videos"."type" = 'short' AND excluded.type = 'video' THEN 'short' ELSE excluded.type END`,
				// Never overwrite known values with null — keep the previously fetched value.
				duration: sql`COALESCE(excluded.duration, "videos"."duration")`,
				views: sql`COALESCE(excluded.views, "videos"."views")`,
				// An approximate date (dateExact: false) only fills an empty column, never replacing
				// an already-known date; an exact source (the default) always overwrites.
				publishedAt:
					info.dateExact === false
						? sql`COALESCE("videos"."publishedAt", excluded.publishedAt)`
						: sql`COALESCE(excluded.publishedAt, "videos"."publishedAt")`,
				scheduledAt: sql`excluded.scheduledAt`,
				startedAt:
					info.startedAt === undefined ? sql`"videos"."startedAt"` : sql`excluded.startedAt`,
				membersOnly: sql`excluded.membersOnly`,
				// Omitted (caller can't attest to availability) leaves the existing flag alone.
				// oxlint-disable-next-line anti-slop/no-conditional-empty-object-spread
				...(info.unavailable === undefined ? {} : { unavailable: sql`excluded.unavailable` }),
				unlisted: info.unlisted === undefined ? sql`"videos"."unlisted"` : sql`excluded.unlisted`,
				updatedAt: sql`excluded.updatedAt`,
			},
		})
		.run()
}

/** Upsert a single video and its channel stub. */
export function upsertVideo(info: VideoInfo, db: Db = defaultDb): void {
	db.transaction((tx) => {
		upsertVideoInTx(info, tx)
	})
}

/** Upsert multiple videos in one transaction. */
export function upsertVideos(infos: VideoInfo[], db: Db = defaultDb): void {
	if (infos.length === 0) {
		return
	}

	db.transaction((tx) => {
		for (const info of infos) {
			upsertVideoInTx(info, tx)
		}
	})
}

/**
 * The user's history entries among `videoIds`, as `videoId -> progress seconds`: one primary-key
 * range read, no join (callers already hold durations). A video is in history exactly
 * when it is a key. Progress is null for rows saved without a position, and for every row when the
 * user doesn't save positions (then any history row means watched, with no progress to show).
 * Callers decide watched with `isWatched(map.get(id), video.duration)`.
 */
export async function getHistoryProgress(
	user: User,
	videoIds: string[],
	db: Db = defaultDb,
): Promise<Map<string, number | null>> {
	const history = new Map<string, number | null>()
	const track = user.preferences.watchHistory && user.preferences.savePlayerPosition

	if (videoIds.length === 0) {
		return history
	}

	const historyId = systemPlaylistId(user.id, 'history')

	const rows = await db
		.select({ videoId: playlistVideosTable.videoId, progress: playlistVideosTable.progress })
		.from(playlistVideosTable)
		.where(
			and(
				eq(playlistVideosTable.playlistId, historyId),
				inIds(playlistVideosTable.videoId, videoIds),
			),
		)

	for (const row of rows) {
		history.set(row.videoId, track ? row.progress : null)
	}

	return history
}

/** Ids among `videos` the user has finished, per `isWatched`. */
export function watchedIds(
	videos: { id: string; duration: number | null }[],
	history: Map<string, number | null>,
): Set<string> {
	const watched = new Set<string>()

	for (const { id, duration } of videos) {
		// oxlint-disable-next-line typescript/no-non-null-assertion
		if (history.has(id) && isWatched(history.get(id)!, duration)) {
			watched.add(id)
		}
	}

	return watched
}

/**
 * Attach the account's watch progress to videos that don't come from the database (YouTube
 * search, channel tabs, YouTube playlists). Returns copies, so shared caches stay unpersonalized.
 */
export async function withWatchProgress<Video extends VideoCardData>(
	user: User | null,
	videos: Video[],
	db: Db = defaultDb,
): Promise<Video[]> {
	if (!user) {
		return videos.map((video) => ({ ...video, progress: null }))
	}

	const history = await getHistoryProgress(
		user,
		videos.map((video) => video.id),
		db,
	)

	return videos.map((video) => ({ ...video, progress: history.get(video.id) ?? null }))
}

/**
 * The user's state for a video on the watch page: one SELECT of scalar subqueries, each a
 * primary-key probe on `video_ratings`, `playlist_videos`, `subscriptions` or `videos` — no scans. The progress probe is
 * skipped (a constant null) unless the user saves watch history and player positions.
 */
// oxlint-disable-next-line eslint/max-params
export function getVideoState(
	user: User,
	videoId: string,
	channelId: string,
	db: Db = defaultDb,
): VideoState {
	const watchLaterId = systemPlaylistId(user.id, 'watch_later')

	const progress =
		user.preferences.watchHistory && user.preferences.savePlayerPosition
			? sql`(SELECT progress FROM playlist_videos WHERE playlistId = ${systemPlaylistId(user.id, 'history')} AND videoId = ${videoId})`
			: sql`NULL`

	const row = db.get<{
		rating: Rating
		watchLater: number
		subscribed: number
		progress: number | null
		duration: number | null
	}>(sql`SELECT
		COALESCE((SELECT value FROM video_ratings WHERE userId = ${user.id} AND videoId = ${videoId}), 0) AS rating,
		EXISTS (SELECT 1 FROM playlist_videos WHERE playlistId = ${watchLaterId} AND videoId = ${videoId}) AS watchLater,
		EXISTS (SELECT 1 FROM subscriptions WHERE userId = ${user.id} AND channelId = ${channelId}) AS subscribed,
		(SELECT duration FROM videos WHERE id = ${videoId}) AS duration,
		${progress} AS progress`)

	// A SELECT without FROM always yields one row
	invariant(row !== undefined, 'video state query returned no row')

	return {
		rating: row.rating,
		subscribed: row.subscribed === 1,
		watchLater: row.watchLater === 1,
		progress: row.progress,
		resumeAt: resumeAt(row.progress, row.duration),
	}
}
