import { asc, eq, sql, type SQL } from 'drizzle-orm'
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing'

import { playlistVideosTable } from './db/schema/library'
import type { LibraryDb as Db } from './db/types'

/*
 * The order of a playlist: `playlist_videos.rank` is a
 * `fractional-indexing` key, smallest at the top. A key is generated from its neighbours, so a
 * write to one row never renumbers another.
 *
 * Call these inside the transaction that writes the key: SQLite has one writer, so a key read and
 * written in one transaction can't be handed out twice. The library and the import both write
 * playlists, which is why this lives in `server/`.
 */

/** The key of the top entry; null for an empty playlist. One read of the `(playlistId, rank)` index. */
function firstRank(playlistId: string, db: Db): string | null {
	const row = db
		.select({ rank: playlistVideosTable.rank })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank))
		.limit(1)
		.get()

	return row?.rank ?? null
}

/** A key above every entry of the playlist. */
export function rankAtTop(playlistId: string, db: Db): string {
	return generateKeyBetween(null, firstRank(playlistId, db))
}

/** `count` keys above every entry of the playlist, in order: the first is the new top. */
export function ranksAtTop(playlistId: string, count: number, db: Db): string[] {
	return generateNKeysBetween(null, firstRank(playlistId, db), count)
}

/** `count` keys for a new playlist, top first. */
export function rankSequence(count: number): string[] {
	return generateNKeysBetween(null, null, count)
}

/** A key between two neighbours; null is the top or the bottom of the playlist. */
export function rankBetween(above: string | null, below: string | null): string {
	return generateKeyBetween(above, below)
}

const BASE_62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/**
 * The key of row `n` of a playlist numbered from the top: 'd' and four base62 digits, a valid
 * integer key for up to 62^4 (14.7 million) rows. The `playlist_rank` migration filled `rank` with
 * this expression, and `rerankByAddedAt` reuses it.
 */
function rowNumberRank(n: SQL): SQL {
	function digit(divisor: number): SQL {
		return sql`substr(${BASE_62}, ${n} / ${divisor} % 62 + 1, 1)`
	}

	return sql`'d' || ${digit(238_328)} || ${digit(3844)} || ${digit(62)} || ${digit(1)}`
}

/**
 * Re-rank a whole playlist by when each video was added, newest first. Only for history, whose
 * order is recency and which has no manual order to lose (R4): a Takeout import adds watches
 * anywhere in time, and this puts them in their place. Only rows whose key changes are written.
 */
export function rerankByAddedAt(playlistId: string, db: Db): void {
	db.run(sql`
		UPDATE playlist_videos
		SET rank = ${rowNumberRank(sql`ordered.n`)}
		FROM (
			SELECT videoId, ROW_NUMBER() OVER (ORDER BY addedAt DESC, videoId ASC) AS n
			FROM playlist_videos
			WHERE playlistId = ${playlistId}
		) AS ordered
		WHERE playlist_videos.playlistId = ${playlistId}
			AND playlist_videos.videoId = ordered.videoId
			AND playlist_videos.rank <> ${rowNumberRank(sql`ordered.n`)}
	`)
}
