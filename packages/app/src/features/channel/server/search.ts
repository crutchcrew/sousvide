import type { VideoCardData } from '#/lib/video-card'
import { cached } from '#/server/cache'
import { browse, getChannelPage } from '#/server/channel'
import { fromLockupVideo, parseVideoRenderer } from '#/server/video-card'
import { parseLockup } from '#/server/youtube'

const MINUTE = 60_000

/** Longest channel-search query sent upstream. */
export const CHANNEL_SEARCH_MAX = 100

/** One page of channel-search results. */
export interface ChannelSearchPage {
	videos: VideoCardData[]
	/** Opaque cursor for the next page; null on the last page. */
	nextCursor: string | null
}

/** What both the first search response and its continuations expose. */
interface SearchFeed {
	videos: Awaited<ReturnType<Awaited<ReturnType<typeof getChannelPage>>['search']>>['videos']
	has_continuation: boolean
	getContinuation: () => Promise<SearchFeed>
}

/** A continuation waiting for "More results"; `next` memoizes the page it leads to. */
interface SearchContinuation {
	id: string
	query: string
	feed: SearchFeed
	expiresAt: number
	next?: Promise<ChannelSearchPage>
}

const SEARCH_TTL = 15 * MINUTE

/** Most continuations kept at once; the oldest are dropped first. */
const SEARCH_CONTINUATIONS_MAX = 500

/** Insertion-ordered, so the first key is always the oldest. */
const continuations = new Map<string, SearchContinuation>()

function parseSearchPage(feed: SearchFeed, id: string, query: string): ChannelSearchPage {
	const videos = feed.videos.flatMap((node) => {
		/* Channel search answers with `Video` renderers; lockups cover newer layouts. */
		const video = parseVideoRenderer(node)

		if (video) {
			return [video]
		}

		const lockup = parseLockup(node)

		return lockup && lockup.type !== 'short' ? [fromLockupVideo(lockup)] : []
	})

	if (!feed.has_continuation) {
		return { videos, nextCursor: null }
	}

	const now = Date.now()

	for (const [key, entry] of continuations) {
		if (entry.expiresAt > now && continuations.size < SEARCH_CONTINUATIONS_MAX) {
			break
		}

		continuations.delete(key)
	}

	const nextCursor = crypto.randomUUID()
	continuations.set(nextCursor, { id, query, feed, expiresAt: now + SEARCH_TTL })

	return { videos, nextCursor }
}

/**
 * The page after the one whose `nextCursor` is `cursor`, or null when the cursor is unknown, expired
 * or another search's. Rejects when YouTube fails.
 */
export function continueChannelSearch(
	id: string,
	query: string,
	cursor: string,
): Promise<ChannelSearchPage> | null {
	const continuation = continuations.get(cursor)

	if (
		continuation?.id !== id ||
		// The first page, and so its cursor, is shared by every casing of a query.
		continuation.query.toLowerCase() !== query.toLowerCase() ||
		continuation.expiresAt <= Date.now()
	) {
		return null
	}

	// oxlint-disable-next-line typescript/promise-function-async
	continuation.next ??= browse(() => continuation.feed.getContinuation()).then((feed) =>
		parseSearchPage(feed, id, query),
	)
	const { next } = continuation

	// A failed load is retried by the next request instead of staying cached.
	next.catch(() => {
		delete continuation.next
	})

	return next
}

/**
 * Searches one channel's videos with `Channel.search`. The first page is cached per channel and
 * query for 15 minutes; `cursor` (a previous page's `nextCursor`) loads the page after it. An
 * unknown or expired cursor falls back to the first page. Throws when YouTube fails, so the
 * caller can tell "unavailable" from "no results".
 */
// oxlint-disable-next-line typescript/promise-function-async
export function searchChannel(
	id: string,
	query: string,
	cursor?: string,
): Promise<ChannelSearchPage> {
	const next = cursor === undefined ? null : continueChannelSearch(id, query, cursor)

	if (next !== null) {
		return next
	}

	return cached(`channel:search:${id}:${query.toLowerCase()}`, SEARCH_TTL, async () => {
		const page = await getChannelPage(id)
		// oxlint-disable-next-line typescript/promise-function-async
		const results = await browse(() => page.search(query))

		return parseSearchPage(results, id, query)
	})
}
