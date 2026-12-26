import { and, desc, eq, gte, isNull } from 'drizzle-orm'

import { feedEventsTable } from '#/server/db/schema/feed'
import type { LibraryDb as Db } from '#/server/db/types'

const HOUR = 60 * 60_000

/** An impression counts half as much for every 12 hours that pass, so a card comes back by itself. */
const FATIGUE_HALF_LIFE = 12 * HOUR

/** Past this an impression weighs under 2% of a new one, so older rows are not read. */
const FATIGUE_WINDOW = 72 * HOUR

/** Bounds the read for an account that reloads all day: the newest 50 full pages. */
const IMPRESSIONS_READ = 3000

/** Cards past the first 24 (six rows of four) were served but probably never scrolled to. */
const LIKELY_SEEN_POSITIONS = 24

const DEEP_POSITION_WEIGHT = 0.5

/**
 * Fatigue from which a video rests. One showing near the top rests it for about 6 hours; one
 * further down only lowers its odds.
 */
const RESTING_FATIGUE = 0.7

/**
 * Showings near the top within the window that rest a video whatever their age. By fatigue alone, one
 * shown once a day never rests, and a daily visitor would see the same videos all week.
 */
const RESTING_SHOWINGS = 2

/**
 * What a channel the user keeps skipping adds to its videos. Weak on purpose: three cards nobody
 * opened, perhaps all from one page, halve a new video's odds but never rest it by themselves.
 */
export const SKIPPED_CHANNEL_FATIGUE = 0.25

/** How steeply fatigue lowers a score: one new showing near the top divides it by 5. */
const FATIGUE_PENALTY = 4

export interface Shown {
	fatigue: number
	/** The latest showing, in epoch milliseconds. */
	lastShownAt: number
}

/**
 * How recently and how often the home feed showed the user each video they didn't open. Read on
 * every request and never cached: a reload has to know what the load before it showed.
 */
export function videoFatigue(userId: string, db: Db, now = Date.now()): Map<string, Shown> {
	const since = new Date(now - FATIGUE_WINDOW)

	const rows = db
		.select({
			videoId: feedEventsTable.videoId,
			position: feedEventsTable.position,
			shownAt: feedEventsTable.shownAt,
		})
		.from(feedEventsTable)
		.where(
			and(
				eq(feedEventsTable.userId, userId),
				gte(feedEventsTable.shownAt, since),
				isNull(feedEventsTable.clickedAt),
			),
		)
		.orderBy(desc(feedEventsTable.shownAt))
		.limit(IMPRESSIONS_READ)
		.all()

	const shown = new Map<string, Shown>()
	const showings = new Map<string, number>()

	for (const { videoId, position, shownAt } of rows) {
		const nearTop = position < LIKELY_SEEN_POSITIONS
		const weight = nearTop ? 1 : DEEP_POSITION_WEIGHT
		const age = Math.max(0, now - shownAt.getTime())
		const added = weight * 0.5 ** (age / FATIGUE_HALF_LIFE)
		const entry = shown.get(videoId)

		// Rows come newest first, so the first one of a video is its latest showing.
		if (entry) {
			entry.fatigue += added
		} else {
			shown.set(videoId, { fatigue: added, lastShownAt: shownAt.getTime() })
		}

		if (nearTop) {
			showings.set(videoId, (showings.get(videoId) ?? 0) + 1)
		}
	}

	for (const [videoId, entry] of shown) {
		if ((showings.get(videoId) ?? 0) >= RESTING_SHOWINGS) {
			entry.fatigue = Math.max(entry.fatigue, RESTING_FATIGUE)
		}
	}

	return shown
}

/** Candidates in the order the feed uses them up: `resting` only once `fresh` has run out. */
export interface FatigueTiers<T> {
	fresh: T[]
	resting: T[]
}

/**
 * Splits candidates into those to show first, with scores lowered by fatigue, and those resting.
 * Resting ones are kept rather than dropped, so they can still fill a feed that runs out of others.
 */
export function restTired<T extends { score: number }>(
	candidates: T[],
	fatigueOf: (candidate: T) => number,
): FatigueTiers<T> {
	const fresh: T[] = []
	const resting: T[] = []

	for (const candidate of candidates) {
		const fatigue = fatigueOf(candidate)

		if (fatigue >= RESTING_FATIGUE) {
			resting.push(candidate)
		} else {
			fresh.push({ ...candidate, score: candidate.score / (1 + FATIGUE_PENALTY * fatigue) })
		}
	}

	return { fresh, resting }
}
