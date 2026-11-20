import { type } from 'arktype'

import { cursorKind, decodeCursor, encodeCursor, type CursorKind } from '#/server/cursor'
import type { SearchItem } from '#/server/invidious/search-types'

import { getChannelTab, type ApiChannelTab, type ChannelTabOptions } from './tabs'

const tokenSchema = type({ token: 'string > 0' })

export interface ChannelTabCursorPage {
	items: SearchItem[]
	/** Pass as `?cursor=` for the next page; null on the last one. */
	nextCursor: string | null
}

/*
 * A tab pages by YouTube's continuation token, which already names its channel, tab and sort. The
 * cursor's kind names the channel and the tab too, so a cursor from another tab or channel is
 * `INVALID_CURSOR` here instead of that list's items under this one's owner.
 */
function tabCursor(id: string, tab: ApiChannelTab): CursorKind<typeof tokenSchema> {
	return cursorKind(`channel-${tab}:${id}`, tokenSchema)
}

/**
 * One page of a channel tab for the native API: `getChannelTab` behind the opaque cursor. `sortBy`
 * orders the first page; a cursor keeps the order of the page that handed it out.
 */
export async function getChannelTabPage(
	id: string,
	tab: ApiChannelTab,
	options: { cursor: string | null; sortBy: ChannelTabOptions['sortBy'] },
): Promise<ChannelTabCursorPage> {
	const kind = tabCursor(id, tab)

	const page = await getChannelTab(id, tab, {
		continuation: options.cursor === null ? undefined : decodeCursor(kind, options.cursor).token,
		sortBy: options.sortBy,
	})

	return {
		items: page.items,
		nextCursor:
			page.continuation === null ? null : encodeCursor(kind, { token: page.continuation }),
	}
}
