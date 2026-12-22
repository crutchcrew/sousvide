import { systemPlaylistId } from '#/server/db/schema/library'
import { HttpError } from '#/server/http'
import { parseHistoryQuery, type PlaylistVideoRow } from '#/server/library'
import type { User } from '#/server/user'

import { HISTORY_PAGE_SIZE, listPlaylistEntries } from './playlist-entries'

/** One page of the watch history, as the history page and its partial render it. */
export interface HistoryPage {
	playlistId: string
	query: string
	videos: PlaylistVideoRow[]
	/** The `?…` of the next page; null on the last one. */
	olderSearch: string | null
}

/** Loads the page that `?q=` and `?cursor=` name; null for a query or a cursor that is not one. */
export function loadHistoryPage(user: User, params: URLSearchParams): HistoryPage | null {
	const query = parseHistoryQuery(params.get('q'))

	if (query === null) {
		return null
	}

	const playlistId = systemPlaylistId(user.id, 'history')

	try {
		const { entries, nextCursor } = listPlaylistEntries(playlistId, {
			cursor: params.get('cursor') ?? undefined,
			limit: HISTORY_PAGE_SIZE,
			query,
		})

		const older = new URLSearchParams(query === '' ? {} : { q: query })

		if (nextCursor !== null) {
			older.set('cursor', nextCursor)
		}

		return {
			playlistId,
			query,
			videos: entries,
			olderSearch: nextCursor === null ? null : `?${older}`,
		}
	} catch (error) {
		// A cursor that is not one of this list's.
		if (error instanceof HttpError) {
			return null
		}

		throw error
	}
}
