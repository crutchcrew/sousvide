import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import { eq, sql } from 'drizzle-orm'

import { db } from '#/server/db'
import { chunks } from '#/server/db/chunks'
import { hiddenChannelsTable } from '#/server/db/schema/feed'
import {
	PLAYLIST_ENTRY_KEY,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	videoRatingsTable,
} from '#/server/db/schema/library'
import { IMPORT_LIMITS } from '#/server/limits'
import { ranksAtTop, rerankByAddedAt } from '#/server/playlist-rank'

import { selectHistoryToStore } from './history-cap'
import { insertChannels, insertVideos, updatePlayerDurations } from './metadata'
import { lastFirst, unrated, userPlaylistId, videoCount } from './playlist'
import type { ParsedHistoryEntry, ParsedPlaylist, ParsedSubscription } from './takeout'

/**
 * Rows per TRANSACTION: each import transaction covers at most this many rows so that
 * a long import doesn't block the event loop for long. Measured on a 422k-entry (150 MB) history:
 * 1,000 rows blocked ~110 ms per transaction (other requests p95 268 ms); 200 rows gives p95 84 ms.
 * The event loop is yielded between transactions so other requests can proceed.
 */
const CHUNK_TX = 200

export interface ImportCounts {
	/** Rows that were new to the user's library. */
	added: number
	/** Rows that were already there (re-importing the same takeout is safe). */
	existing: number
}

/** Each insert ignores rows the user already has, so its change count is the number added. */
async function insertNew<T>(rows: T[], insert: (chunk: T[]) => number): Promise<ImportCounts> {
	let added = 0

	for (const chunk of chunks(rows, CHUNK_TX)) {
		added += db.transaction(() => insert(chunk))
		// oxlint-disable-next-line eslint/no-await-in-loop -- Let other requests run between write transactions.
		await yieldToEventLoop()
	}

	return { added, existing: rows.length - added }
}

export async function importSubscriptions(
	userId: string,
	subscriptions: ParsedSubscription[],
): Promise<ImportCounts> {
	return insertNew(subscriptions, (chunk) => {
		insertChannels(chunk.map(({ channelId, title }) => ({ id: channelId, title })))

		return db
			.insert(subscriptionsTable)
			.values(
				chunk.map(({ channelId, createdAt }) => ({
					userId,
					channelId,
					createdAt: createdAt === undefined ? undefined : new Date(createdAt),
				})),
			)
			.onConflictDoNothing()
			.run().changes
	})
}

export async function importHiddenChannels(
	userId: string,
	channels: ParsedSubscription[],
): Promise<ImportCounts> {
	return insertNew(channels, (chunk) => {
		insertChannels(chunk.map(({ channelId, title }) => ({ id: channelId, title })))

		return db
			.insert(hiddenChannelsTable)
			.values(chunk.map(({ channelId }) => ({ userId, channelId })))
			.onConflictDoNothing()
			.run().changes
	})
}

export async function importDislikes(userId: string, ids: string[]): Promise<ImportCounts> {
	return insertNew(ids, (chunk) => {
		insertVideos(chunk.map((videoId) => ({ videoId })))

		return db
			.insert(videoRatingsTable)
			.values(chunk.map((videoId) => ({ userId, videoId, value: -1 as const })))
			.onConflictDoNothing()
			.run().changes
	})
}

/**
 * History keeps one entry per video at its latest watch, so `existing` also counts re-watches that
 * merged into an entry.
 * Idempotent: re-importing the same takeout keeps the latest watch time per video.
 *
 * Imported watches land anywhere in time. Each chunk goes in at the top with valid keys, so the
 * playlist stays writable between chunks, and once they are all in the whole history is re-ranked
 * by watch time. History is the one playlist that may be: its order is recency, never manual.
 */
export async function importHistory(
	userId: string,
	entries: ParsedHistoryEntry[],
	mergeMode: 'latest' | 'insert-only' = 'latest',
): Promise<ImportCounts & { capped: number }> {
	const playlistId = systemPlaylistId(userId, 'history')

	// Each stored video's latest watch, in ms: what an imported watch has to beat to move it.
	const stored = new Map(
		db
			.select({ videoId: playlistVideosTable.videoId, addedAt: playlistVideosTable.addedAt })
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, playlistId))
			.all()
			.map(({ videoId, addedAt }) => [videoId, addedAt.getTime()]),
	)

	const { keep, capped, cappedRows } = selectHistoryToStore(
		entries,
		stored,
		IMPORT_LIMITS.historyEntries,
	)

	let added = 0
	// Set once a committed chunk inserted a watch or moved one to a later time: nothing else
	// changes the order, so an import of only known watches leaves the history as it is.
	let reordered = false

	// Synthetic watch times establish ordering only; existing watches keep their real times and metadata.
	const pending =
		mergeMode === 'insert-only' ? keep.filter((entry) => !stored.has(entry.videoId)) : keep

	// A watch and a position can come from different backups. Only a newer position
	// (including an explicit watched marker) may replace a saved one.
	const newer = sql`excluded.progressAt > coalesce(${playlistVideosTable.progressAt}, -1)`

	try {
		for (const chunk of chunks(pending, CHUNK_TX)) {
			const before = videoCount(playlistId)
			db.transaction(() => {
				insertVideos(chunk)
				updatePlayerDurations(playlistId, chunk)

				const ranks = ranksAtTop(playlistId, chunk.length, db)

				const insert = db.insert(playlistVideosTable).values(
					chunk.map(({ videoId, watchedAt, progress, progressAt }, index) => ({
						progressAt: progressAt === undefined ? null : new Date(progressAt),
						progress,
						playlistId,
						videoId,
						rank: ranks[index],
						addedAt: new Date(watchedAt),
					})),
				)

				if (mergeMode === 'insert-only') {
					insert.onConflictDoNothing({ target: PLAYLIST_ENTRY_KEY }).run()
				} else {
					// A known video keeps its key here; the re-rank below places it by its latest watch.
					insert
						.onConflictDoUpdate({
							target: PLAYLIST_ENTRY_KEY,
							set: {
								addedAt: sql`max(${playlistVideosTable.addedAt}, excluded.addedAt)`,
								progress: sql`CASE WHEN ${newer} THEN excluded.progress ELSE ${playlistVideosTable.progress} END`,
								progressAt: sql`CASE WHEN ${newer} THEN excluded.progressAt ELSE ${playlistVideosTable.progressAt} END`,
							},
							setWhere: sql`excluded.addedAt > ${playlistVideosTable.addedAt} OR ${newer}`,
						})
						.run()
				}
			})
			const inserted = videoCount(playlistId) - before
			added += inserted
			reordered ||=
				inserted > 0 ||
				(mergeMode === 'latest' &&
					chunk.some(
						// A video missing from the snapshot was recorded during the import: assume it moved.
						({ videoId, watchedAt }) => watchedAt > (stored.get(videoId) ?? -Infinity),
					))
			// oxlint-disable-next-line eslint/no-await-in-loop
			await yieldToEventLoop()
		}
	} finally {
		// Also after a failed chunk, so what did get in is in its place.
		if (reordered) {
			rerankByAddedAt(playlistId, db)
		}
	}

	return { added, existing: entries.length - added - cappedRows, capped }
}

export interface PlaylistImportCounts extends ImportCounts {
	playlists: number
}

/**
 * Merges playlists into the library: Watch later and Liked videos into the built-in playlists,
 * others by title into the playlist of that name (or a new one). Videos are only ever added.
 * Idempotent: re-running the same import is safe.
 *
 * New videos go on top, newest first and same-time ones in source order. Stored entries keep their
 * ranks: re-ranking would undo a manual order.
 */
export async function importPlaylists(
	userId: string,
	playlists: ParsedPlaylist[],
	fromBackup = false,
): Promise<PlaylistImportCounts> {
	const total: PlaylistImportCounts = { playlists: 0, added: 0, existing: 0 }

	for (const { title, kind, videos } of playlists) {
		const playlistId = kind
			? systemPlaylistId(userId, kind)
			: userPlaylistId(userId, title, fromBackup)

		let added = 0

		// Oldest first: each chunk goes above the one before, so the newest video ends at the top. The
		// source goes in reversed, so the stable sort leaves the first of same-time videos at the top.
		const oldestFirst = lastFirst(videos).toSorted((a, b) => a.addedAt - b.addedAt)

		for (const batch of chunks(oldestFirst, CHUNK_TX)) {
			const before = videoCount(playlistId)
			db.transaction(() => {
				insertVideos(batch)

				const chunk = fromBackup && kind === 'liked' ? unrated(userId, batch) : batch

				if (chunk.length === 0) {
					return
				}

				// The keys ascend from the new top, so the newest video of the chunk takes the first.
				const ranks = ranksAtTop(playlistId, chunk.length, db).toReversed()

				db.insert(playlistVideosTable)
					.values(
						chunk.map(({ videoId, addedAt }, index) => ({
							playlistId,
							videoId,
							rank: ranks[index],
							addedAt: new Date(addedAt),
						})),
					)
					.onConflictDoNothing({ target: PLAYLIST_ENTRY_KEY })
					.run()
			})
			added += videoCount(playlistId) - before
			// oxlint-disable-next-line eslint/no-await-in-loop
			await yieldToEventLoop()
		}

		total.playlists += 1
		total.added += added
		total.existing += videos.length - added
	}

	return total
}
