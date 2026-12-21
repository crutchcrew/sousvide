// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { and, asc, eq, gt, inArray, lt, ne, notExists, sql } from 'drizzle-orm'

import { db as defaultDb } from '#/server/db'
import { chunks, SQLITE_VAR_LIMIT } from '#/server/db/chunks'
import {
	commentListItemsTable,
	commentListsTable,
	commentsTable,
} from '#/server/db/schema/comments'
import {
	feedEventsTable,
	feedFeedbackTable,
	hiddenChannelsTable,
	hiddenVideosTable,
} from '#/server/db/schema/feed'
import {
	playlistVideosTable,
	subscriptionsTable,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { channelsTable, videoDetailsTable, videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import { registerJob, tick } from '#/server/jobs/runner'
import { counter } from '#/server/metrics'

const DAY = 24 * 60 * 60_000

const DETAILS_TTL_MS = 7 * DAY

/** A stored comment list nobody opened or refreshed this long is dropped; it is imported again on demand. */
const COMMENT_LISTS_TTL_MS = 14 * DAY

/** How long a channel must have gone without a refresh (and without subscribers) to be pruned. */
const CHANNEL_IDLE_MS = 30 * DAY

/** Rows per delete statement / channels per selection page. Stays under SQLITE_VAR_LIMIT. */
const BATCH_SIZE = SQLITE_VAR_LIMIT

const pruned = counter('cache_pruned_rows_total', 'Rows deleted by the cache pruning job, by table')

export interface PruneCacheResult {
	/** Total rows deleted; what `tick` logs. */
	count: number
	videoDetails: number
	commentLists: number
	comments: number
	videos: number
	channels: number
}

export interface PruneCacheOpts {
	db?: Db
	now?: Date
}

// oxlint-disable-next-line eslint/func-style, eslint/no-promise-executor-return, typescript/promise-function-async, typescript/strict-void-return
const yieldToLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Deletes expired `video_details` rows, one statement (= one transaction) per batch. */
async function pruneVideoDetails(database: Db, cutoff: Date): Promise<number> {
	let total = 0

	for (;;) {
		const { changes } = database
			.delete(videoDetailsTable)
			.where(
				inArray(
					videoDetailsTable.videoId,
					database
						.select({ id: videoDetailsTable.videoId })
						.from(videoDetailsTable)
						// oxlint-disable-next-line unicorn/max-nested-calls
						.where(lt(videoDetailsTable.fetchedAt, cutoff))
						.limit(BATCH_SIZE),
				),
			)
			.run()

		total += changes

		if (changes < BATCH_SIZE) {
			return total
		}

		// oxlint-disable-next-line eslint/no-await-in-loop
		await yieldToLoop()
	}
}

/**
 * Deletes comment lists last fetched before `cutoff`, with their items (they cascade), one statement
 * per batch. Lists have a composite key, so batches are picked by rowid.
 */
async function pruneCommentLists(database: Db, cutoff: Date): Promise<number> {
	let total = 0

	for (;;) {
		const expired = database
			.select({ rowid: sql<number>`${commentListsTable}.rowid`.mapWith(Number) })
			.from(commentListsTable)
			.where(lt(commentListsTable.fetchedAt, cutoff))
			.limit(BATCH_SIZE)
			.all()
			.map(({ rowid }) => rowid)

		if (expired.length === 0) {
			return total
		}

		database
			.delete(commentListsTable)
			.where(inArray(sql`${commentListsTable}.rowid`, expired))
			.run()

		total += expired.length

		if (expired.length < BATCH_SIZE) {
			return total
		}

		// oxlint-disable-next-line eslint/no-await-in-loop
		await yieldToLoop()
	}
}

function noListReferences(database: Db) {
	const references = database
		.select({ one: sql`1` })
		.from(commentListItemsTable)
		.where(eq(commentListItemsTable.commentId, commentsTable.id))

	return notExists(references)
}

/**
 * Deletes comments no list references any more. Pages through ids so a run does not rescan the
 * comments that stay; each delete rechecks that the comment is still unreferenced.
 */
async function pruneUnreferencedComments(database: Db): Promise<number> {
	let total = 0
	let cursor = ''

	for (;;) {
		const page = database
			.select({ id: commentsTable.id })
			.from(commentsTable)
			.where(and(gt(commentsTable.id, cursor), noListReferences(database)))
			.orderBy(asc(commentsTable.id))
			.limit(BATCH_SIZE)
			.all()

		if (page.length === 0) {
			return total
		}

		const ids = page.map((row) => row.id)

		total += database
			.delete(commentsTable)
			.where(and(inArray(commentsTable.id, ids), noListReferences(database)))
			.run().changes

		if (page.length < BATCH_SIZE) {
			return total
		}

		// oxlint-disable-next-line typescript/no-non-null-assertion
		cursor = page.at(-1)!.id

		// oxlint-disable-next-line eslint/no-await-in-loop
		await yieldToLoop()
	}
}

async function pruneComments(
	database: Db,
	now: number,
): Promise<{ commentLists: number; comments: number }> {
	const commentLists = await pruneCommentLists(database, new Date(now - COMMENT_LISTS_TTL_MS))
	const comments = await pruneUnreferencedComments(database)

	return { commentLists, comments }
}

/** Live channel guards, rechecked in every transaction that deletes its videos or the channel. */
function channelPrunable(database: Db, channelId: string, idleCutoffMs: number) {
	return and(
		eq(channelsTable.id, channelId),
		lt(sql`coalesce(${channelsTable.refreshedAt}, ${channelsTable.createdAt})`, idleCutoffMs),
		notExists(
			database
				.select({ one: sql`1` })
				.from(subscriptionsTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(subscriptionsTable.channelId, channelsTable.id)),
		),
		notExists(
			database
				.select({ one: sql`1` })
				.from(feedFeedbackTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(feedFeedbackTable.targetId, channelsTable.id)),
		),
		notExists(
			database
				.select({ one: sql`1` })
				.from(hiddenChannelsTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(hiddenChannelsTable.channelId, channelsTable.id)),
		),
		notExists(
			database
				.select({ one: sql`1` })
				.from(feedEventsTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(feedEventsTable.channelId, channelsTable.id)),
		),
	)
}

function isChannelPrunable(database: Db, channelId: string, idleCutoffMs: number): boolean {
	return (
		database
			.select({ one: sql`1` })
			.from(channelsTable)
			.where(channelPrunable(database, channelId, idleCutoffMs))
			.get() !== undefined
	)
}

/**
 * The ids in `ids` that user data still points at: a playlist entry (history, likes, Watch later,
 * user playlists), feed feedback, a hidden video, a like or dislike, or a retained feed event. A
 * stored "no action" (0) rating isn't the user's data and goes with the video.
 *
 * One statement per table for the whole batch. Only `playlist_videos` has an index on the video id;
 * the others lead with the user, so a check per video would scan (or skip-scan) the table once per
 * video, and `feed_events` gets a row per impression.
 */
function referencedVideoIds(database: Db, ids: string[]): Set<string> {
	const references = [
		database
			.selectDistinct({ id: playlistVideosTable.videoId })
			.from(playlistVideosTable)
			.where(inArray(playlistVideosTable.videoId, ids)),
		database
			.selectDistinct({ id: feedEventsTable.videoId })
			.from(feedEventsTable)
			.where(inArray(feedEventsTable.videoId, ids)),
		database
			.selectDistinct({ id: feedFeedbackTable.targetId })
			.from(feedFeedbackTable)
			.where(inArray(feedFeedbackTable.targetId, ids)),
		database
			.selectDistinct({ id: hiddenVideosTable.videoId })
			.from(hiddenVideosTable)
			.where(inArray(hiddenVideosTable.videoId, ids)),
		database
			.selectDistinct({ id: videoRatingsTable.videoId })
			.from(videoRatingsTable)
			.where(and(inArray(videoRatingsTable.videoId, ids), ne(videoRatingsTable.value, 0))),
	]

	return new Set(references.flatMap((query) => query.all().map((row) => row.id)))
}

/**
 * Deletes one batch of a channel's videos that nothing references, with their details and "no
 * action" ratings, in one transaction. The channel and reference checks run inside it, so a
 * reference added after an earlier batch still protects its video. Returns the videos deleted, or
 * null when the channel is no longer prunable.
 */
function pruneVideoBatch(
	database: Db,
	{ channelId, idleCutoffMs }: { channelId: string; idleCutoffMs: number },
	ids: string[],
): number | null {
	return database.transaction((tx) => {
		if (!isChannelPrunable(tx, channelId, idleCutoffMs)) {
			return null
		}

		// The ids were read before earlier batches yielded; a video may have moved channel since.
		const current = tx
			.select({ id: videosTable.id })
			.from(videosTable)
			.where(and(inArray(videosTable.id, ids), eq(videosTable.channelId, channelId)))
			.all()
			.map((row) => row.id)

		const referenced = referencedVideoIds(tx, current)
		const doomed = current.filter((id) => !referenced.has(id))

		if (doomed.length === 0) {
			return 0
		}

		// The ratings FK has no ON DELETE, so the zero-value rows must go first. A like or dislike
		// left behind (it was checked above) makes the video delete fail instead of losing it.
		tx.delete(videoRatingsTable)
			.where(and(inArray(videoRatingsTable.videoId, doomed), eq(videoRatingsTable.value, 0)))
			.run()

		tx.delete(videoDetailsTable).where(inArray(videoDetailsTable.videoId, doomed)).run()

		return tx
			.delete(videosTable)
			.where(and(inArray(videosTable.id, doomed), eq(videosTable.channelId, channelId)))
			.run().changes
	})
}

/**
 * Deletes one channel's unreferenced videos, a batch per transaction with a yield between batches,
 * and then the channel row itself if nothing references it any more. Returns the rows deleted.
 */
async function pruneChannel(
	database: Db,
	channelId: string,
	idleCutoffMs: number,
): Promise<Pick<PruneCacheResult, 'videos' | 'channels'>> {
	if (!isChannelPrunable(database, channelId, idleCutoffMs)) {
		return { videos: 0, channels: 0 }
	}

	let videos = 0

	const ids = database
		.select({ id: videosTable.id })
		.from(videosTable)
		.where(eq(videosTable.channelId, channelId))
		.all()
		.map((row) => row.id)

	// Reserve a binding for the channel id in the video delete.
	for (const batch of chunks(ids, BATCH_SIZE - 1)) {
		const deleted = pruneVideoBatch(database, { channelId, idleCutoffMs }, batch)

		if (deleted === null) {
			return { videos, channels: 0 }
		}

		videos += deleted
		// oxlint-disable-next-line eslint/no-await-in-loop
		await yieldToLoop()
	}

	// Only when no subscription and no remaining video points at it. Both are also foreign keys, so
	// a mistake here fails loudly instead of orphaning rows.
	const channels = database
		.delete(channelsTable)
		.where(
			and(
				channelPrunable(database, channelId, idleCutoffMs),
				notExists(
					// oxlint-disable-next-line unicorn/max-nested-calls
					database
						.select({ one: sql`1` })
						.from(videosTable)
						// oxlint-disable-next-line unicorn/max-nested-calls
						.where(eq(videosTable.channelId, channelsTable.id)),
				),
			),
		)
		.run().changes

	return { videos, channels }
}

/**
 * DATA-5: prunes cached YouTube data nobody needs.
 *
 * 1. `video_details` rows fetched more than 7 days ago (a pure cache, refetched on demand), and
 *    `comment_lists` fetched more than 14 days ago with their items, then the `comments` rows no
 *    list references (imported again when someone opens the comments).
 * 2. Channels nobody subscribes to and that haven't been refreshed for 30 days: their videos that no
 *    playlist (history, likes, watch later, user playlists), rating, hidden video, feed feedback or
 *    feed event references, then the channel row if no subscription or video still points at it.
 *
 * The age signal is `channels.refreshedAt`, falling back to `createdAt` for a channel never
 * refreshed; the schema keeps no unsubscribe time. Browsing an unsubscribed channel page does not
 * advance `refreshedAt`, so even a browsed channel can be pruned and refetched. This is acceptable
 * for cache data. Channels named by `feed_feedback`, `hidden_channels` or retained `feed_events`
 * are kept too. Videos go a batch per transaction, which rechecks the channel and every reference
 * first, with a yield to the event loop between batches and between channels.
 */
export async function pruneCache(opts: PruneCacheOpts = {}): Promise<PruneCacheResult> {
	const database = opts.db ?? defaultDb
	const now = (opts.now ?? new Date()).getTime()

	const videoDetails = await pruneVideoDetails(database, new Date(now - DETAILS_TTL_MS))
	const { commentLists, comments } = await pruneComments(database, now)

	// Raw ms: the coalesce() expression has no column type to encode a Date.
	const idleCutoffMs = now - CHANNEL_IDLE_MS
	let videos = 0
	let channels = 0
	let cursor = ''

	for (;;) {
		const page = database
			.select({ id: channelsTable.id })
			.from(channelsTable)
			.where(
				and(
					gt(channelsTable.id, cursor),
					lt(sql`coalesce(${channelsTable.refreshedAt}, ${channelsTable.createdAt})`, idleCutoffMs),
					notExists(
						// oxlint-disable-next-line unicorn/max-nested-calls
						database
							.select({ one: sql`1` })
							.from(subscriptionsTable)
							// oxlint-disable-next-line unicorn/max-nested-calls
							.where(eq(subscriptionsTable.channelId, channelsTable.id)),
					),
				),
			)
			.orderBy(asc(channelsTable.id))
			.limit(100)
			.all()

		for (const { id } of page) {
			// oxlint-disable-next-line eslint/no-await-in-loop
			const result = await pruneChannel(database, id, idleCutoffMs)
			videos += result.videos
			channels += result.channels
			// oxlint-disable-next-line eslint/no-await-in-loop
			await yieldToLoop()
		}

		if (page.length < 100) {
			break
		}

		// oxlint-disable-next-line typescript/no-non-null-assertion
		cursor = page.at(-1)!.id
	}

	pruned.inc(videoDetails, { table: 'video_details' })
	pruned.inc(commentLists, { table: 'comment_lists' })
	pruned.inc(comments, { table: 'comments' })
	pruned.inc(videos, { table: 'videos' })
	pruned.inc(channels, { table: 'channels' })
	const count = videoDetails + commentLists + comments + videos + channels

	if (count > 0) {
		invariant.log(
			`[jobs] cache-prune: video_details=${videoDetails} comment_lists=${commentLists} comments=${comments} videos=${videos} channels=${channels}`,
		)
	}

	return { count, videoDetails, commentLists, comments, videos, channels }
}

registerJob({
	name: 'cache-prune',
	intervalMs: DAY,
	// oxlint-disable-next-line typescript/promise-function-async
	run: tick('cache-prune', () => pruneCache()),
})
