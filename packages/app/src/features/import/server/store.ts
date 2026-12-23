import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import { eq, sql } from 'drizzle-orm'

import { db } from '#/server/db'
import { chunks } from '#/server/db/chunks'
import {
	PLAYLIST_ENTRY_KEY,
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
} from '#/server/db/schema/library'
import { IMPORT_LIMITS } from '#/server/limits'
import { ranksAtTop, rerankByAddedAt } from '#/server/playlist-rank'

import { selectHistoryToStore } from './history-cap'
import { insertChannels, insertVideos, updatePlayerDurations } from './metadata'
import {
	dateLikes,
	lastFirst,
	unrated,
	userPlaylist,
	videoCount,
	type Backup,
	type ImportedPlaylist,
} from './playlist'
import { CHUNK_TX, insertNew, type ImportCounts } from './store-rows'
import type { ParsedHistoryEntry, ParsedSubscription } from './takeout'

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
 * others by title into the playlist of that name (or a new one, also when that one is shared more
 * widely than the import's). Videos are only ever added.
 * Idempotent: re-running the same import is safe.
 *
 * New videos go on top, newest first and same-time ones in source order; a backup lists them in the
 * playlist's own order, which is kept. Stored entries keep their ranks: re-ranking would undo a manual
 * order.
 */
export async function importPlaylists(
	userId: string,
	playlists: ImportedPlaylist[],
	backup: Backup = null,
): Promise<PlaylistImportCounts> {
	const total: PlaylistImportCounts = { playlists: 0, added: 0, existing: 0 }

	for (const playlist of playlists) {
		const { kind, videos, updatedAt } = playlist

		const { id: playlistId, created } = kind
			? { id: systemPlaylistId(userId, kind), created: false }
			: userPlaylist(userId, playlist, backup)

		let added = 0

		// Bottom first: each chunk goes above the one before, so the newest video ends at the top. The
		// source goes in reversed, so the stable sort leaves the first of same-time videos at the top.
		const reversed = lastFirst(videos)

		const bottomFirst =
			backup === null ? reversed.toSorted((a, b) => a.addedAt - b.addedAt) : reversed

		for (const batch of chunks(bottomFirst, CHUNK_TX)) {
			const before = videoCount(playlistId)
			db.transaction(() => {
				insertVideos(batch)

				const chunk = backup !== null && kind === 'liked' ? unrated(userId, batch, backup) : batch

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

				if (backup !== null && kind === 'liked') {
					dateLikes(userId, chunk)
				}
			})
			added += videoCount(playlistId) - before
			// oxlint-disable-next-line eslint/no-await-in-loop
			await yieldToEventLoop()
		}

		// The inserts above count as updates of the playlist.
		if (created && updatedAt !== undefined) {
			db.update(playlistsTable)
				.set({ updatedAt: new Date(updatedAt) })
				.where(eq(playlistsTable.id, playlistId))
				.run()
		}

		total.playlists += 1
		total.added += added
		total.existing += videos.length - added
	}

	return total
}
