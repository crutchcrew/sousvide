import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import { and, asc, eq, gt, isNull } from 'drizzle-orm'

import { BACKUP_FORMAT, BACKUP_VERSION } from '#/lib/sousvide-backup'
import { db } from '#/server/db'
import { chunks } from '#/server/db/chunks'
import { hiddenChannelsTable, hiddenVideosTable } from '#/server/db/schema/feed'
import {
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'

/** Rows read or written at a time, so a large library never holds up other requests for long. */
const PAGE = 1000

/*
 * What the instance knows about a video, so a backup still names one that is gone from YouTube. Every
 * query below lists its columns: nothing of the account itself may end up in the file.
 */
const VIDEO = {
	title: videosTable.title,
	channelId: videosTable.channelId,
	channelTitle: channelsTable.title,
	duration: videosTable.duration,
}

function subscriptions(userId: string) {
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
function playlistVideos(playlistId: string) {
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

/** Liked videos from the top. Liking one again dates the rating but not the entry, so both dates count. */
function liked(userId: string) {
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

/**
 * The watch history a page at a time, by video id. A video watched during the download moves to the
 * top of the history but keeps its id, so none is left out or listed twice; `watchedAt` has the order.
 */
function* historyPages(userId: string) {
	const historyId = systemPlaylistId(userId, 'history')
	let after = ''

	for (;;) {
		const page = db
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
			.where(
				and(eq(playlistVideosTable.playlistId, historyId), gt(playlistVideosTable.videoId, after)),
			)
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

function dislikes(userId: string) {
	return db
		.select({ videoId: videoRatingsTable.videoId, ratedAt: videoRatingsTable.ratedAt, ...VIDEO })
		.from(videoRatingsTable)
		.innerJoin(videosTable, eq(videosTable.id, videoRatingsTable.videoId))
		.leftJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(and(eq(videoRatingsTable.userId, userId), eq(videoRatingsTable.value, -1)))
		.orderBy(asc(videoRatingsTable.ratedAt), asc(videoRatingsTable.videoId))
		.all()
}

function hiddenChannels(userId: string) {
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

function hiddenVideos(userId: string) {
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

/** A JSON array with a row per line; dates become ISO 8601 strings. */
function* jsonArray(pages: Iterable<object[]>): Generator<string, undefined> {
	yield '['

	let separator = '\n'

	for (const page of pages) {
		if (page.length > 0) {
			yield separator + page.map((row) => JSON.stringify(row)).join(',\n')
			separator = ',\n'
		}
	}

	yield ']'
}

function jsonRows(rows: object[]): Generator<string, undefined> {
	return jsonArray(chunks(rows, PAGE))
}

function* playlists(userId: string): Generator<string, undefined> {
	const ids = db
		.select({ id: playlistsTable.id })
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId), isNull(playlistsTable.kind)))
		.orderBy(asc(playlistsTable.createdAt), asc(playlistsTable.id))
		.all()

	yield '['

	let separator = '\n'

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

		// Deleted since the download began.
		if (head === undefined) {
			continue
		}

		const videos = playlistVideos(id)

		yield `${separator}${JSON.stringify(head).slice(0, -1)},"videos":`
		yield* jsonRows(videos)
		yield '}'
		separator = ',\n'
	}

	yield ']'
}

/** The file in pieces, each read from the database when it is asked for. */
function* backupParts(userId: string, now: Date): Generator<string, undefined> {
	const watchLaterId = systemPlaylistId(userId, 'watch_later')

	const head = JSON.stringify({
		format: BACKUP_FORMAT,
		version: BACKUP_VERSION,
		exportedAt: now,
	})

	yield `${head.slice(0, -1)},\n"subscriptions":`
	yield* jsonRows(subscriptions(userId))
	yield ',\n"playlists":'
	yield* playlists(userId)
	yield ',\n"watchLater":'
	yield* jsonRows(playlistVideos(watchLaterId))
	yield ',\n"liked":'
	yield* jsonRows(liked(userId))
	yield ',\n"dislikes":'
	yield* jsonRows(dislikes(userId))
	yield ',\n"history":'
	yield* jsonArray(historyPages(userId))
	yield ',\n"hiddenChannels":'
	yield* jsonRows(hiddenChannels(userId))
	yield ',\n"hiddenVideos":'
	yield* jsonRows(hiddenVideos(userId))
	yield '}\n'
}

/**
 * The user's whole library as a sousvide backup. It is read and sent as the client takes it, so
 * memory holds a page of history or one playlist, never the file.
 */
export function backupStream(userId: string, now: Date): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder()
	const parts = backupParts(userId, now)
	let cancelled = false

	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			await yieldToEventLoop()

			if (cancelled) {
				return
			}

			const part = parts.next()

			if (part.done === true) {
				controller.close()
			} else {
				controller.enqueue(encoder.encode(part.value))
			}
		},
		cancel() {
			cancelled = true
		},
	})
}
