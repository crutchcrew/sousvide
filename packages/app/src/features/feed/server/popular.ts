import { and, desc, eq, isNotNull, lte, notExists, sql } from 'drizzle-orm'

import type { AislistOptions } from '#/server/aislist'
import { cached } from '#/server/cache'
import { config } from '#/server/config'
import { db as defaultDb } from '#/server/db'
import { aislistChannelsTable } from '#/server/db/schema/aislist'
import { channelsTable, videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'
import type { popularContract } from '#/server/invidious/contracts/popular'
import { relativeDate } from '#/server/invidious/relative-date'
import { videoThumbnails } from '#/server/invidious/urls'

interface PopularRow {
	id: string
	title: string | null
	duration: number | null
	views: number | null
	publishedAt: Date | null
	channelId: string
	channelTitle: string
}

const POPULAR_LIMIT = 40

const POPULAR_TTL_MS = 900_000

/* Upstream ranks the subscribed channels' recent uploads; ours are the newest ones in the shared channel tables. */
export function popularVideos(
	origin: string,
	database: Db = defaultDb,
	{ now = Date.now(), hideAiChannels = true }: AislistOptions & { now?: number } = {},
): typeof popularContract.infer {
	const published = new Date(now)

	/* In SQL rather than after the LIMIT, so filtered-out channels don't leave the list short. */
	const listed = database
		.select({ one: sql`1` })
		.from(aislistChannelsTable)
		.where(eq(aislistChannelsTable.channelId, channelsTable.id))

	const notListed = config.aislist && hideAiChannels ? notExists(listed) : undefined

	const rows = database
		.select({
			id: videosTable.id,
			title: videosTable.title,
			duration: videosTable.duration,
			views: videosTable.views,
			publishedAt: videosTable.publishedAt,
			channelId: channelsTable.id,
			channelTitle: channelsTable.title,
		})
		.from(videosTable)
		.innerJoin(channelsTable, eq(channelsTable.id, videosTable.channelId))
		.where(
			and(
				isNotNull(videosTable.publishedAt),
				lte(videosTable.publishedAt, published),
				eq(videosTable.unavailable, false),
				eq(videosTable.unlisted, false),
				eq(videosTable.membersOnly, false),
				eq(channelsTable.deleted, false),
				notListed,
			),
		)
		/* No single-column index covers publishedAt, so this ORDER BY LIMIT relies on the 15-minute cache. */
		.orderBy(desc(videosTable.publishedAt))
		.limit(POPULAR_LIMIT)
		.all()

	return rows.map((row) => popularItem(row, origin, now))
}

function popularItem(
	row: PopularRow,
	origin: string,
	now: number,
): (typeof popularContract.infer)[number] {
	const published = Math.floor((row.publishedAt?.getTime() ?? 0) / 1000)

	return {
		type: 'shortVideo',
		title: row.title ?? '',
		videoId: row.id,
		videoThumbnails: videoThumbnails(origin, row.id),
		lengthSeconds: row.duration ?? 0,
		author: row.channelTitle,
		authorId: row.channelId,
		authorUrl: `/channel/${row.channelId}`,
		published,
		publishedText: relativeDate(published, now),
		viewCount: row.views,
	}
}

/* The origin is part of the key because the thumbnail URLs embed it. */
// oxlint-disable-next-line typescript/promise-function-async -- Forward the cache promise; the query itself is synchronous.
export function getPopular(
	origin: string,
	{ hideAiChannels = true }: AislistOptions = {},
): Promise<typeof popularContract.infer> {
	return cached(
		`invidious-popular:${hideAiChannels ? 'hide' : 'all'}:${origin}`,
		POPULAR_TTL_MS,
		// oxlint-disable-next-line typescript/promise-function-async -- The cache loader wraps a synchronous query.
		() => Promise.resolve(popularVideos(origin, defaultDb, { hideAiChannels })),
	)
}
