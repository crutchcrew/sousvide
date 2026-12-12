// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { and, asc, eq, exists, gt, inArray, lt, ne, notExists, sql } from 'drizzle-orm'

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
import { engineOwns } from '#/server/engine'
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

/**
 * Ids of channels and videos that user-owned feedback points at without a foreign key
 * (`feed_feedback.targetId` holds either kind; feed event ids are logical references).
 * Loaded once per run only as a pre-filter. Every delete rechecks live references.
 */
function loadProtectedIds(database: Db): Set<string> {
	const ids = new Set<string>()

	for (const row of database
		.select({ id: feedFeedbackTable.targetId })
		.from(feedFeedbackTable)
		.all()) {
		ids.add(row.id)
	}

	for (const row of database
		.select({ id: hiddenChannelsTable.channelId })
		.from(hiddenChannelsTable)
		.all()) {
		ids.add(row.id)
	}

	for (const row of database
		.select({ id: hiddenVideosTable.videoId })
		.from(hiddenVideosTable)
		.all()) {
		ids.add(row.id)
	}

	for (const row of database
		.selectDistinct({ videoId: feedEventsTable.videoId, channelId: feedEventsTable.channelId })
		.from(feedEventsTable)
		.all()) {
		ids.add(row.videoId)
		ids.add(row.channelId)
	}

	return ids
}

/** Shared live channel guards, including for deletes of its videos and their details. */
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

function videoPrunable(database: Db, channelId: string, idleCutoffMs: number) {
	return and(
		eq(videosTable.channelId, channelId),
		exists(
			database
				.select({ one: sql`1` })
				.from(channelsTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(channelPrunable(database, channelId, idleCutoffMs)),
		),
		notExists(
			database
				.select({ one: sql`1` })
				.from(playlistVideosTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(playlistVideosTable.videoId, videosTable.id)),
		),
		notExists(
			database
				.select({ one: sql`1` })
				.from(feedFeedbackTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(feedFeedbackTable.targetId, videosTable.id)),
		),
		notExists(
			database
				.select({ one: sql`1` })
				.from(hiddenVideosTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(hiddenVideosTable.videoId, videosTable.id)),
		),
		notExists(
			database
				.select({ one: sql`1` })
				.from(feedEventsTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(eq(feedEventsTable.videoId, videosTable.id)),
		),
		// A like or dislike is the user's data; a stored "no action" (0) row isn't, and goes with the video.
		notExists(
			database
				.select({ one: sql`1` })
				.from(videoRatingsTable)
				// oxlint-disable-next-line unicorn/max-nested-calls
				.where(and(eq(videoRatingsTable.videoId, videosTable.id), ne(videoRatingsTable.value, 0))),
		),
	)
}

/**
 * Deletes one channel's unreferenced videos (chunked, one transaction per chunk) and then the
 * channel row itself if nothing references it any more. Every delete rechecks live references and
 * the channel age. Returns the rows deleted.
 */
// oxlint-disable-next-line eslint/max-params
function pruneChannel(
	database: Db,
	channelId: string,
	protectedIds: Set<string>,
	idleCutoffMs: number,
): Pick<PruneCacheResult, 'videos' | 'channels'> {
	let videos = 0

	const ids = database
		.select({ id: videosTable.id })
		.from(videosTable)
		.where(eq(videosTable.channelId, channelId))
		.all()
		.map((row) => row.id)
		.filter((id) => !protectedIds.has(id))

	// Reserve bindings for the video/channel ids and channel age cutoff in the live guards.
	for (const chunk of chunks(ids, BATCH_SIZE - 3)) {
		videos += database.transaction(
			(tx) => {
				if (isSubscribed(tx, channelId)) {
					return 0
				}

				// A video on any user's playlist (watch later, likes, history, custom) is kept. Playlists
				// are keyed by playlistId first, so this is one scan of playlist_videos per chunk.
				const keep = new Set(
					tx
						.select({ id: playlistVideosTable.videoId })
						.from(playlistVideosTable)
						.where(inArray(playlistVideosTable.videoId, chunk))
						.all()
						.map((row) => row.id),
				)

				const doomed = chunk.filter((id) => !keep.has(id))

				if (doomed.length === 0) {
					return 0
				}

				const eligible = and(
					inArray(videosTable.id, doomed),
					videoPrunable(tx, channelId, idleCutoffMs),
				)

				// The ratings FK has no ON DELETE, so the zero-value rows must go first.
				tx.delete(videoRatingsTable)
					.where(
						inArray(
							videoRatingsTable.videoId,
							tx.select({ id: videosTable.id }).from(videosTable).where(eligible),
						),
					)
					.run()

				tx.delete(videoDetailsTable)
					.where(
						inArray(
							videoDetailsTable.videoId,
							tx.select({ id: videosTable.id }).from(videosTable).where(eligible),
						),
					)
					.run()

				return tx.delete(videosTable).where(eligible).run().changes
			},
			{ behavior: 'immediate' },
		)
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

function isSubscribed(database: Db, channelId: string): boolean {
	return (
		database
			.select({ one: sql`1` })
			.from(subscriptionsTable)
			.where(eq(subscriptionsTable.channelId, channelId))
			.get() !== undefined
	)
}

/**
 * DATA-5: prunes cached YouTube data nobody needs.
 *
 * 1. `video_details` rows fetched more than 7 days ago (a pure cache, refetched on demand), and
 *    `comment_lists` fetched more than 14 days ago with their items, then the `comments` rows no
 *    list references (imported again when someone opens the comments).
 * 2. Channels nobody subscribes to and that haven't been refreshed for 30 days: their videos that no
 *    playlist (history, likes, watch later, user playlists), feed feedback or feed event references, then the
 *    channel row if no subscription or video still points at it.
 *
 * The age signal is `channels.refreshedAt`, falling back to `createdAt` for a channel never
 * refreshed; the schema keeps no unsubscribe time. Browsing an unsubscribed channel page does not
 * advance `refreshedAt`, so even a browsed channel can be pruned and refetched. This is acceptable
 * for cache data. Channels named by `feed_feedback` or retained `feed_events` are kept too.
 * Every channel-pruning delete rechecks references, subscriptions, playlists and channel age.
 */
export async function pruneCache(opts: PruneCacheOpts = {}): Promise<PruneCacheResult> {
	const database = opts.db ?? defaultDb
	const now = (opts.now ?? new Date()).getTime()

	const videoDetails = await pruneVideoDetails(database, new Date(now - DETAILS_TTL_MS))
	const { commentLists, comments } = await pruneComments(database, now)

	// Raw ms: the coalesce() expression has no column type to encode a Date.
	const idleCutoffMs = now - CHANNEL_IDLE_MS
	const protectedIds = loadProtectedIds(database)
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
			if (protectedIds.has(id)) {
				continue
			}

			const result = pruneChannel(database, id, protectedIds, idleCutoffMs)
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

// The engine runs it instead when it owns `jobs:cache-prune` (`engine/src/jobs/cache_prune.rs`)
if (!engineOwns('jobs:cache-prune')) {
	registerJob({
		name: 'cache-prune',
		intervalMs: DAY,
		// oxlint-disable-next-line typescript/promise-function-async
		run: tick('cache-prune', () => pruneCache()),
	})
}
