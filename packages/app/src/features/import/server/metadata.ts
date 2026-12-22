import { sql } from 'drizzle-orm'

import { db } from '#/server/db'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'

import type { ParsedHistoryEntry, ParsedVideo } from './takeout'

/** Adds channels we haven't seen yet; known channels keep their (fresher) metadata. */
export function insertChannels(channels: { id: string; title: string }[]): void {
	if (channels.length === 0) {
		return
	}

	db.insert(channelsTable).values(channels).onConflictDoNothing().run()
}

/**
 * Adds videos we haven't seen yet, as stubs for the refresh job to fill in. Known videos only gain
 * what they were missing.
 */
export function insertVideos(videos: ParsedVideo[]): void {
	insertChannels(
		videos.flatMap(({ channelId, channelTitle }) =>
			channelId === null || channelId === undefined
				? []
				: [{ id: channelId, title: channelTitle ?? channelId }],
		),
	)
	db.insert(videosTable)
		.values(
			videos.map(({ videoId, channelId, title, duration, views }) => ({
				id: videoId,
				channelId,
				title,
				duration,
				views,
			})),
		)
		.onConflictDoUpdate({
			target: videosTable.id,
			set: {
				title: sql`coalesce(${videosTable.title}, excluded.title)`,
				channelId: sql`coalesce(${videosTable.channelId}, excluded.channelId)`,
				duration: sql`coalesce(${videosTable.duration}, excluded.duration)`,
				views: sql`coalesce(${videosTable.views}, excluded.views)`,
			},
		})
		.run()
}

/** Before merging history, let a newer player position correct a stub's estimated length. */
export function updatePlayerDurations(playlistId: string, entries: ParsedHistoryEntry[]): void {
	const positions = entries.flatMap(({ videoId, playerDuration, progressAt }) =>
		playerDuration === undefined || progressAt === undefined
			? []
			: [sql`(${videoId}, ${playerDuration}, ${progressAt})`],
	)

	if (positions.length === 0) {
		return
	}

	db.run(sql`
		WITH positions(id, duration, savedAt) AS (VALUES ${sql.join(positions, sql`, `)})
		UPDATE videos SET duration = positions.duration
		FROM positions
		WHERE videos.id = positions.id AND videos.updatedAt IS NULL
			AND videos.duration IS NOT positions.duration
			AND NOT EXISTS (
				SELECT 1 FROM playlist_videos
				WHERE playlistId = ${playlistId} AND videoId = positions.id AND progressAt >= positions.savedAt
			)
	`)
}
