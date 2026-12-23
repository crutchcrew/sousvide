import { and, asc, desc, eq, gt, inArray, isNull, type SQL } from 'drizzle-orm'

import { db } from '#/server/db'
import { chunks, SQLITE_VAR_LIMIT } from '#/server/db/chunks'
import { hiddenChannelsTable, hiddenVideosTable } from '#/server/db/schema/feed'
import {
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	videoRatingsTable,
	type PLAYLIST_PRIVACY,
} from '#/server/db/schema/library'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'

/** Rows read at a time, so a large library never holds up other requests for long. */
const PAGE = 1000

/** What the instance knows about a video; null where it knows nothing. */
export interface LibraryVideo {
	videoId: string
	title: string | null
	channelId: string | null
	channelTitle: string | null
	/** In seconds. */
	duration: number | null
}

export interface LibraryChannel {
	channelId: string
	title: string
	createdAt: Date
}

export interface LibraryPlaylistVideo extends LibraryVideo {
	addedAt: Date
}

export interface LibraryPlaylist {
	title: string
	description: string
	privacy: (typeof PLAYLIST_PRIVACY)[number]
	createdAt: Date
	updatedAt: Date
	/** From the top. */
	videos: LibraryPlaylistVideo[]
}

export interface LibraryLikedVideo extends LibraryPlaylistVideo {
	ratedAt: Date | null
}

export interface LibraryDislike extends LibraryVideo {
	ratedAt: Date
}

export interface LibraryWatch extends LibraryVideo {
	watchedAt: Date
	/** Where playback stopped, in seconds; may be a fraction. */
	progress: number | null
	progressAt: Date | null
}

export interface LibraryHiddenChannel extends Omit<LibraryChannel, 'title'> {
	title: string | null
}

export interface LibraryHiddenVideo extends LibraryVideo {
	createdAt: Date
}

/*
 * What the instance knows about a video, so an export still names one that is gone from YouTube. Every
 * query below lists its columns: nothing of the account itself may end up in the file.
 */
const VIDEO = {
	title: videosTable.title,
	channelId: videosTable.channelId,
	channelTitle: channelsTable.title,
	duration: videosTable.duration,
}

export function readSubscriptions(userId: string): LibraryChannel[] {
	return db
		.select({
			channelId: subscriptionsTable.channelId,
			title: channelsTable.title,
			createdAt: subscriptionsTable.createdAt,
		})
		.from(subscriptionsTable)
		.innerJoin(channelsTable, eq(channelsTable.id, subscriptionsTable.channelId))
		.where(eq(subscriptionsTable.userId, userId))
		.orderBy(asc(subscriptionsTable.createdAt), asc(subscriptionsTable.channelId))
		.all()
}

/** A playlist's videos from the top. */
function playlistVideos(playlistId: string): LibraryPlaylistVideo[] {
	return db
		.select({
			videoId: playlistVideosTable.videoId,
			addedAt: playlistVideosTable.addedAt,
			...VIDEO,
		})
		.from(playlistVideosTable)
		.innerJoin(videosTable, eq(videosTable.id, playlistVideosTable.videoId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank), asc(playlistVideosTable.videoId))
		.all()
}

/** The user's own playlists, each read when it is asked for, so one at a time is in memory. */
export function* readPlaylists(userId: string): Generator<LibraryPlaylist, undefined> {
	const ids = db
		.select({ id: playlistsTable.id })
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId), isNull(playlistsTable.kind)))
		.orderBy(asc(playlistsTable.createdAt), asc(playlistsTable.id))
		.all()

	for (const { id } of ids) {
		const head = db
			.select({
				title: playlistsTable.title,
				description: playlistsTable.description,
				privacy: playlistsTable.privacy,
				createdAt: playlistsTable.createdAt,
				updatedAt: playlistsTable.updatedAt,
			})
			.from(playlistsTable)
			.where(eq(playlistsTable.id, id))
			.get()

		// Undefined when it was deleted since the download began.
		if (head !== undefined) {
			yield { ...head, videos: playlistVideos(id) }
		}
	}
}

/** Watch later from the top. */
export function readWatchLater(userId: string): LibraryPlaylistVideo[] {
	return playlistVideos(systemPlaylistId(userId, 'watch_later'))
}

/** Liked videos from the top. Liking one again dates the rating but not the entry, so both dates count. */
export function readLiked(userId: string): LibraryLikedVideo[] {
	return db
		.select({
			videoId: playlistVideosTable.videoId,
			addedAt: playlistVideosTable.addedAt,
			ratedAt: videoRatingsTable.ratedAt,
			...VIDEO,
		})
		.from(playlistVideosTable)
		.innerJoin(videosTable, eq(videosTable.id, playlistVideosTable.videoId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.leftJoin(
			videoRatingsTable,
			and(
				eq(videoRatingsTable.userId, userId),
				eq(videoRatingsTable.videoId, playlistVideosTable.videoId),
			),
		)
		.where(eq(playlistVideosTable.playlistId, systemPlaylistId(userId, 'liked')))
		.orderBy(asc(playlistVideosTable.rank), asc(playlistVideosTable.videoId))
		.all()
}

/** The history entries `which` matches, in no order yet. */
function watches(historyId: string, which: SQL) {
	return db
		.select({
			videoId: playlistVideosTable.videoId,
			watchedAt: playlistVideosTable.addedAt,
			progress: playlistVideosTable.progress,
			progressAt: playlistVideosTable.progressAt,
			...VIDEO,
		})
		.from(playlistVideosTable)
		.innerJoin(videosTable, eq(videosTable.id, playlistVideosTable.videoId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(and(eq(playlistVideosTable.playlistId, historyId), which))
}

/**
 * The watch history a page at a time, by video id. A video watched during the download moves to the
 * top of the history but keeps its id, so none is left out or listed twice; `watchedAt` has
 * the order. For a file in the order of the watches, see `readHistoryByTime`.
 */
export function* readHistory(userId: string): Generator<LibraryWatch[], undefined> {
	const historyId = systemPlaylistId(userId, 'history')
	let after = ''

	for (;;) {
		const page = watches(historyId, gt(playlistVideosTable.videoId, after))
			.orderBy(asc(playlistVideosTable.videoId))
			.limit(PAGE)
			.all()

		const last = page.at(-1)

		if (last === undefined) {
			return
		}

		after = last.videoId

		yield page
	}
}

/**
 * The watch history a page at a time by `watchedAt`, for a file whose order counts. The order is
 * that of the moment the download began: only ids and times are held for the whole history, and a
 * video watched since keeps its place and time, so none is left out or listed twice. One removed
 * since is left out. Watches of the same time come in the order of the history page, or its reverse.
 */
export function* readHistoryByTime(
	userId: string,
	first: 'newest' | 'oldest',
): Generator<LibraryWatch[], undefined> {
	const historyId = systemPlaylistId(userId, 'history')

	const newest = db
		.select({ videoId: playlistVideosTable.videoId, watchedAt: playlistVideosTable.addedAt })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, historyId))
		.orderBy(
			desc(playlistVideosTable.addedAt),
			asc(playlistVideosTable.rank),
			asc(playlistVideosTable.videoId),
		)
		.all()

	for (const page of chunks(first === 'newest' ? newest : newest.toReversed(), SQLITE_VAR_LIMIT)) {
		const ids = page.map(({ videoId }) => videoId)
		const rows = watches(historyId, inArray(playlistVideosTable.videoId, ids)).all()
		const byId = new Map(rows.map((row) => [row.videoId, row]))

		const present = page.flatMap(({ videoId, watchedAt }) => {
			const row = byId.get(videoId)

			return row === undefined ? [] : [{ ...row, watchedAt }]
		})

		if (present.length > 0) {
			yield present
		}
	}
}

export function readDislikes(userId: string): LibraryDislike[] {
	return db
		.select({ videoId: videoRatingsTable.videoId, ratedAt: videoRatingsTable.ratedAt, ...VIDEO })
		.from(videoRatingsTable)
		.innerJoin(videosTable, eq(videosTable.id, videoRatingsTable.videoId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(and(eq(videoRatingsTable.userId, userId), eq(videoRatingsTable.value, -1)))
		.orderBy(asc(videoRatingsTable.ratedAt), asc(videoRatingsTable.videoId))
		.all()
}

export function readHiddenChannels(userId: string): LibraryHiddenChannel[] {
	return db
		.select({
			channelId: hiddenChannelsTable.channelId,
			title: channelsTable.title,
			createdAt: hiddenChannelsTable.createdAt,
		})
		.from(hiddenChannelsTable)
		.leftJoin(channelsTable, eq(channelsTable.id, hiddenChannelsTable.channelId))
		.where(eq(hiddenChannelsTable.userId, userId))
		.orderBy(asc(hiddenChannelsTable.createdAt), asc(hiddenChannelsTable.channelId))
		.all()
}

export function readHiddenVideos(userId: string): LibraryHiddenVideo[] {
	return db
		.select({
			videoId: hiddenVideosTable.videoId,
			createdAt: hiddenVideosTable.createdAt,
			...VIDEO,
		})
		.from(hiddenVideosTable)
		.leftJoin(videosTable, eq(videosTable.id, hiddenVideosTable.videoId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(eq(hiddenVideosTable.userId, userId))
		.orderBy(asc(hiddenVideosTable.createdAt), asc(hiddenVideosTable.videoId))
		.all()
}
