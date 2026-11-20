import { type } from 'arktype'

import { cursorKind, decodeCursor, encodeCursor, type CursorKind } from '#/server/cursor'

/* YouTube answers nothing useful this deep, and the bound keeps a forged cursor's offset small. */
const MAX_PAGE = 10_000

const pageSchema = type({ page: `2 <= number.integer <= ${MAX_PAGE}` })

type PageCursor = CursorKind<typeof pageSchema>

/*
 * Search and channel search page by number upstream: YouTube takes a result offset, not a token.
 * The cursor hides that number, and each list has its own kind, so one's cursor is
 * `INVALID_CURSOR` on the other, and one channel's on another channel.
 */
export const searchCursor: PageCursor = cursorKind('search', pageSchema)

export function channelSearchCursor(channelId: string): PageCursor {
	return cursorKind(`channel-search:${channelId}`, pageSchema)
}

/** The page a `?cursor=` names, 1 without one; 400 `INVALID_CURSOR` for anything this list did not hand out. */
export function cursorPage(kind: PageCursor, cursor: string | null): number {
	return cursor === null ? 1 : decodeCursor(kind, cursor).page
}

/**
 * The cursor of the page after `page`, or null when `page` is the last one: YouTube has no more
 * results, or `page` is the deepest one this server asks for.
 */
export function nextPageCursor(kind: PageCursor, page: number, hasMore: boolean): string | null {
	return hasMore && page < MAX_PAGE ? encodeCursor(kind, { page: page + 1 }) : null
}
