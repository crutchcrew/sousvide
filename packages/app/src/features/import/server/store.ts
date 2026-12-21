import { and, eq, sql } from 'drizzle-orm'

import { db } from '#/server/db'
import {
	PLAYLIST_ENTRY_KEY,
	PLAYLIST_KINDS,
	playlistsTable,
	playlistVideosTable,
	subscriptionsTable,
	systemPlaylistId,
	systemPlaylistTitle,
} from '#/server/db/schema/library'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'
import { IMPORT_LIMITS } from '#/server/limits'
import { ranksAtTop, rerankByAddedAt } from '#/server/playlist-rank'

import { selectHistoryToStore } from './history-cap'
import type { ParsedHistoryEntry, ParsedPlaylist, ParsedSubscription } from './takeout'

/** Rows per INSERT: keeps every statement well under SQLite's bound-parameter limit. */
const CHUNK = 500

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

function chunks<T>(rows: T[], size = CHUNK): T[][] {
	return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) =>
		rows.slice(i * size, (i + 1) * size),
	)
}

/** Yields to the event loop so other requests can proceed between import transactions. */
// oxlint-disable-next-line typescript/promise-function-async
function yieldToEventLoop(): Promise<void> {
	// oxlint-disable-next-line eslint/no-promise-executor-return, eslint/no-undef, typescript/strict-void-return
	return new Promise((resolve) => setImmediate(resolve))
}

/** Adds channels we haven't seen yet; known channels keep their (fresher) metadata. */
function insertChannels(channels: { id: string; title: string }[]): void {
	if (channels.length === 0) {
		return
	}

	db.insert(channelsTable).values(channels).onConflictDoNothing().run()
}

/**
 * Adds videos we haven't seen yet, as stubs for the refresh job to fill in. Known videos only gain
 * what they were missing.
 */
function insertVideos(
	videos: { id: string; channelId?: string | null; title?: string | null }[],
): void {
	db.insert(videosTable)
		.values(videos)
		.onConflictDoUpdate({
			target: videosTable.id,
			set: {
				title: sql`coalesce(${videosTable.title}, excluded.title)`,
				channelId: sql`coalesce(${videosTable.channelId}, excluded.channelId)`,
			},
		})
		.run()
}

export async function importSubscriptions(
	userId: string,
	subscriptions: ParsedSubscription[],
): Promise<ImportCounts> {
	let added = 0

	for (const txChunk of chunks(subscriptions, CHUNK_TX)) {
		added += db.transaction(() => {
			let txAdded = 0

			for (const chunk of chunks(txChunk)) {
				insertChannels(chunk.map(({ channelId, title }) => ({ id: channelId, title })))
				txAdded += db
					.insert(subscriptionsTable)
					.values(chunk.map(({ channelId }) => ({ userId, channelId })))
					.onConflictDoNothing()
					.run().changes
			}

			return txAdded
		})
		// oxlint-disable-next-line eslint/no-await-in-loop
		await yieldToEventLoop()
	}

	return { added, existing: subscriptions.length - added }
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

	const stored = new Set(
		db
			.select({ videoId: playlistVideosTable.videoId })
			.from(playlistVideosTable)
			.where(eq(playlistVideosTable.playlistId, playlistId))
			.all()
			.map(({ videoId }) => videoId),
	)

	const { keep, capped, cappedRows } = selectHistoryToStore(
		entries,
		stored,
		IMPORT_LIMITS.historyEntries,
	)

	let added = 0

	// Synthetic watch times establish ordering only; existing watches keep their real times and metadata.
	const pending =
		mergeMode === 'insert-only' ? keep.filter((entry) => !stored.has(entry.videoId)) : keep

	try {
		for (const txChunk of chunks(pending, CHUNK_TX)) {
			const before = videoCount(playlistId)
			db.transaction(() => {
				for (const chunk of chunks(txChunk)) {
					insertChannels(
						chunk.flatMap(({ channelId, channelTitle }) =>
							// oxlint-disable-next-line typescript/strict-boolean-expressions
							channelId ? [{ id: channelId, title: channelTitle ?? channelId }] : [],
						),
					)
					insertVideos(
						chunk.map(({ videoId, channelId, title }) => ({ id: videoId, channelId, title })),
					)

					const ranks = ranksAtTop(playlistId, chunk.length, db)

					const insert = db.insert(playlistVideosTable).values(
						chunk.map(({ videoId, watchedAt }, index) => ({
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
								set: { addedAt: sql`max(${playlistVideosTable.addedAt}, excluded.addedAt)` },
							})
							.run()
					}
				}
			})
			added += videoCount(playlistId) - before
			// oxlint-disable-next-line eslint/no-await-in-loop
			await yieldToEventLoop()
		}
	} finally {
		// Also after a failed chunk, so what did get in is in its place.
		rerankByAddedAt(playlistId, db)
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
): Promise<PlaylistImportCounts> {
	const total: PlaylistImportCounts = { playlists: 0, added: 0, existing: 0 }

	for (const { title, kind, videos } of playlists) {
		const playlistId = kind ? systemPlaylistId(userId, kind) : userPlaylistId(userId, title)

		let added = 0

		// Oldest first: each chunk goes above the one before, so the newest video ends at the top. The
		// source goes in reversed, so the stable sort leaves the first of same-time videos at the top.
		const oldestFirst = lastFirst(videos).toSorted((a, b) => a.addedAt - b.addedAt)

		for (const txChunk of chunks(oldestFirst, CHUNK_TX)) {
			const before = videoCount(playlistId)
			db.transaction(() => {
				for (const chunk of chunks(txChunk)) {
					insertVideos(chunk.map(({ videoId }) => ({ id: videoId })))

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
				}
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

/** The source last first; a video listed twice at one time keeps its first place (NewPipe). */
function lastFirst(videos: ParsedPlaylist['videos']): ParsedPlaylist['videos'] {
	const reversed = videos.toReversed()
	const last = new Map(reversed.map((v, i) => [`${v.videoId}@${v.addedAt}`, i] as const))

	return reversed.filter((v, i) => last.get(`${v.videoId}@${v.addedAt}`) === i)
}

/**
 * The user's own playlist with this title, created if missing. Built-in playlists own their titles,
 * so an imported playlist named like one gets a suffix.
 */
function userPlaylistId(userId: string, title: string): string {
	let playlistTitle = title

	if (PLAYLIST_KINDS.some((kind) => systemPlaylistTitle(kind) === title)) {
		playlistTitle = `${title} (imported)`
	}

	db.insert(playlistsTable).values({ userId, title: playlistTitle }).onConflictDoNothing().run()

	// oxlint-disable-next-line typescript/no-non-null-assertion
	return db
		.select({ id: playlistsTable.id })
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, playlistTitle)))
		.get()!.id
}

/**
 * Counts added videos from the trigger-maintained count: an upsert's `changes` also counts the
 * existing rows it updates, so it can't tell how many rows an insert added.
 */
function videoCount(playlistId: string): number {
	return (
		db
			.select({ videoCount: playlistsTable.videoCount })
			.from(playlistsTable)
			.where(eq(playlistsTable.id, playlistId))
			.get()?.videoCount ?? 0
	)
}
