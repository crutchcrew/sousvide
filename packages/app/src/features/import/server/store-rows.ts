import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import { eq, sql } from 'drizzle-orm'

import { db } from '#/server/db'
import { chunks } from '#/server/db/chunks'
import { hiddenChannelsTable, hiddenVideosTable } from '#/server/db/schema/feed'
import { videoRatingsTable } from '#/server/db/schema/library'

import type { ParsedRatedVideo } from './formats/common'
import { insertChannels, insertVideos } from './metadata'
import type { Backup } from './playlist'
import type { ParsedPlaylistVideo, ParsedSubscription } from './takeout'

/**
 * Rows per TRANSACTION: each import transaction covers at most this many rows so that
 * a long import doesn't block the event loop for long. Measured on a 422k-entry (150 MB) history:
 * 1,000 rows blocked ~110 ms per transaction (other requests p95 268 ms); 200 rows gives p95 84 ms.
 * The event loop is yielded between transactions so other requests can proceed.
 */
export const CHUNK_TX = 200

export interface ImportCounts {
	/** Rows that were new to the user's library. */
	added: number
	/** Rows that were already there (re-importing the same takeout is safe). */
	existing: number
}

/** Each insert ignores rows the user already has, so its change count is the number added. */
export async function insertNew<T>(
	rows: T[],
	insert: (chunk: T[]) => number,
): Promise<ImportCounts> {
	let added = 0

	for (const chunk of chunks(rows, CHUNK_TX)) {
		added += db.transaction(() => insert(chunk))
		// oxlint-disable-next-line eslint/no-await-in-loop -- Let other requests run between write transactions.
		await yieldToEventLoop()
	}

	return { added, existing: rows.length - added }
}

export async function importHiddenChannels(
	userId: string,
	channels: ParsedSubscription[],
): Promise<ImportCounts> {
	return insertNew(channels, (chunk) => {
		insertChannels(chunk.map(({ channelId, title }) => ({ id: channelId, title })))

		return db
			.insert(hiddenChannelsTable)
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

/** `addedAt` is when the video was hidden. */
export async function importHiddenVideos(
	userId: string,
	videos: ParsedPlaylistVideo[],
): Promise<ImportCounts> {
	return insertNew(videos, (chunk) => {
		insertVideos(chunk)

		return db
			.insert(hiddenVideosTable)
			.values(
				chunk.map(({ videoId, addedAt }) => ({ userId, videoId, createdAt: new Date(addedAt) })),
			)
			.onConflictDoNothing()
			.run().changes
	})
}

/** A rating the user has now stays; as with likes, a sousvide backup may replace a removed one. */
export async function importDislikes(
	userId: string,
	videos: ParsedRatedVideo[],
	backup: Backup,
): Promise<ImportCounts> {
	return insertNew(videos, (chunk) => {
		insertVideos(chunk)

		const insert = db.insert(videoRatingsTable).values(
			chunk.map(({ videoId, ratedAt }) => ({
				userId,
				videoId,
				value: -1 as const,
				ratedAt: ratedAt === undefined ? undefined : new Date(ratedAt),
			})),
		)

		return backup === 'sousvide'
			? insert
					.onConflictDoUpdate({
						target: [videoRatingsTable.userId, videoRatingsTable.videoId],
						set: { value: sql`excluded.value`, ratedAt: sql`excluded.ratedAt` },
						setWhere: eq(videoRatingsTable.value, 0),
					})
					.run().changes
			: insert.onConflictDoNothing().run().changes
	})
}
