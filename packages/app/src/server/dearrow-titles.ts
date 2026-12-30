import type { User } from '#/server/user'

import { config } from './config'
import { DEFAULT_PREFERENCES } from './db/schema/users'
import { getDeArrowBranding } from './dearrow'
import type { PlaylistVideoRow } from './library'

/**
 * How long a page waits for the titles it doesn't have yet. Measured on 2026-12-28 from one machine:
 * one prefix takes 128 ms (p50) to 244 ms (max), and the ~30 of a cold page 700 ms, six at a time. So
 * a cold page shows the first few, and the rest are cached for the next one.
 */
const BUDGET_MS = 300

interface Lookup {
	baseUrl: string
	/** Null for a caller with a deadline of its own. */
	budgetMs: number | null
}

/** The voted titles by video ID; empty, without a request, for a viewer or an instance that has them off. */
async function votedTitles(
	user: Pick<User, 'preferences'> | null,
	videoIds: readonly string[],
	{ baseUrl, budgetMs }: Lookup,
): Promise<Map<string, string>> {
	if (!(user?.preferences ?? DEFAULT_PREFERENCES).dearrowTitles) {
		return new Map()
	}

	const branding = await getDeArrowBranding(videoIds, baseUrl, budgetMs ?? undefined)

	return new Map(
		[...branding].flatMap(([id, { title }]) => (title === null ? [] : [[id, title] as const])),
	)
}

/** A copy with the voted title, or the video itself when there is nothing to replace. */
function retitled<Video extends { title: string | null }>(
	video: Video,
	voted: string | undefined,
): Video {
	return voted === undefined || video.title === null || voted === video.title
		? video
		: { ...video, title: voted, originalTitle: video.title }
}

/**
 * Puts the titles DeArrow users voted for on video cards, with YouTube's in `originalTitle`. Like
 * `withWatchProgress`, apply it after the shared caches: it returns copies, so they stay
 * unpersonalized. A card whose lookup misses the budget keeps YouTube's title.
 */
export async function withDeArrowTitles<
	Card extends { id: string; title: string; originalTitle?: string },
>(
	user: Pick<User, 'preferences'> | null,
	cards: Card[],
	{ baseUrl = config.dearrowUrl, budgetMs = BUDGET_MS }: Partial<Lookup> = {},
): Promise<Card[]> {
	const voted = await votedTitles(
		user,
		cards.map(({ id }) => id),
		{ baseUrl, budgetMs },
	)

	return cards.map((card) => retitled(card, voted.get(card.id)))
}

/** `withDeArrowTitles` for the rows of a library playlist or the history. */
export async function withDeArrowRowTitles(
	user: Pick<User, 'preferences'> | null,
	rows: PlaylistVideoRow[],
	baseUrl = config.dearrowUrl,
): Promise<PlaylistVideoRow[]> {
	const voted = await votedTitles(
		user,
		// A row without a title is a placeholder until its metadata is fetched.
		rows.flatMap((row) => (row.unavailable || row.title === null ? [] : [row.videoId])),
		{ baseUrl, budgetMs: BUDGET_MS },
	)

	return rows.map((row) => retitled(row, voted.get(row.videoId)))
}
