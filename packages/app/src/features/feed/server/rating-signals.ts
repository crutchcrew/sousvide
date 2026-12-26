import { and, desc, eq, ne } from 'drizzle-orm'

import type { Rating } from '#/lib/rating'
import { videoRatingsTable } from '#/server/db/schema/library'
import { videosTable } from '#/server/db/schema/youtube'
import type { LibraryDb as Db } from '#/server/db/types'

const DAY = 86_400_000

/** Only the newest non-zero ratings shape the taste profile, so one request reads a bounded set. */
const RATINGS_READ = 200

/** A rating counts half as much for every 90 days that pass, so old taste fades. */
const AFFINITY_HALF_LIFE = 90 * DAY

/** Net affinity beyond ±3 stops counting: three recent likes already mean "show me this channel". */
const AFFINITY_CAP = 3

/** Each unit of positive affinity adds this much, up to ×2.5 at the cap. */
const LIKE_STEP = 0.5

/** Each unit of negative affinity halves the weight, down to ×0.125 at the cap. */
const DISLIKE_BASE = 0.5

/** Newest liked, and newest watched, videos a build draws its related-video seeds from. */
export const SEED_CANDIDATES = 40

export interface LikedSeed {
	videoId: string
	ratedAt: Date
}

/** What the user's ratings say about the feed, read once per request. */
export interface RatingSignals {
	/** Never shown: a disliked video is gone from every pool. */
	dislikedVideoIds: Set<string>
	/** Latest liked videos, newest first, for seeds. Disliked videos never seed. */
	likedSeeds: LikedSeed[]
	/** Score multiplier per channel the user has an opinion about; any other channel counts ×1. */
	channelMultipliers: Map<string, number>
}

/** Weight of one rating on its channel's affinity: ±1 fading by `AFFINITY_HALF_LIFE`. */
export function ratingWeight(value: Rating, ratedAt: Date, now: number): number {
	const age = Math.max(0, now - ratedAt.getTime())

	return value * 0.5 ** (age / AFFINITY_HALF_LIFE)
}

/** Maps a channel's net affinity to a score multiplier: ×1 at 0, up to ×2.5 liked, down to ×0.125 disliked. */
export function affinityMultiplier(affinity: number): number {
	if (affinity > 0) {
		return 1 + LIKE_STEP * Math.min(affinity, AFFINITY_CAP)
	}

	if (affinity < 0) {
		return DISLIKE_BASE ** Math.min(-affinity, AFFINITY_CAP)
	}

	return 1
}

/**
 * Two cheap reads on the `(userId, ratedAt)` index and the primary key: the newest non-zero
 * ratings (taste and seeds) and every dislike (exclusions). Applied at fetch time, so a new rating
 * takes effect on the next request without rebuilding the cached pools.
 */
export function loadRatingSignals(userId: string, db: Db, now = Date.now()): RatingSignals {
	const recent = db
		.select({
			videoId: videoRatingsTable.videoId,
			value: videoRatingsTable.value,
			ratedAt: videoRatingsTable.ratedAt,
			channelId: videosTable.channelId,
		})
		.from(videoRatingsTable)
		.innerJoin(videosTable, eq(videosTable.id, videoRatingsTable.videoId))
		.where(and(eq(videoRatingsTable.userId, userId), ne(videoRatingsTable.value, 0)))
		.orderBy(desc(videoRatingsTable.ratedAt))
		.limit(RATINGS_READ)
		.all()

	const dislikes = db
		.select({ videoId: videoRatingsTable.videoId })
		.from(videoRatingsTable)
		.where(and(eq(videoRatingsTable.userId, userId), eq(videoRatingsTable.value, -1)))
		.all()

	const affinities = new Map<string, number>()

	for (const { channelId, value, ratedAt } of recent) {
		if (channelId !== null) {
			affinities.set(
				channelId,
				(affinities.get(channelId) ?? 0) + ratingWeight(value, ratedAt, now),
			)
		}
	}

	return {
		dislikedVideoIds: new Set(dislikes.map((row) => row.videoId)),
		likedSeeds: recent.filter((row) => row.value === 1).slice(0, SEED_CANDIDATES),
		channelMultipliers: new Map(
			[...affinities].map(([channelId, affinity]) => [channelId, affinityMultiplier(affinity)]),
		),
	}
}
