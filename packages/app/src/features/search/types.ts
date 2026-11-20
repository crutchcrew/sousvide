import type { Types } from 'youtubei.js'

/** The result-type chips of the search page; no type is "All". */
export const SEARCH_TYPES = ['videos', 'channels', 'shorts', 'playlists', 'live'] as const

export type SearchType = (typeof SEARCH_TYPES)[number]

/** Parses the `type` query parameter; null for "All" or anything unknown. */
export function parseSearchType(value: string | null): SearchType | null {
	return SEARCH_TYPES.find((type) => type === value) ?? null
}

const FILTERS: Record<SearchType, Types.SearchFilters> = {
	videos: { type: 'video' },
	channels: { type: 'channel' },
	shorts: { type: 'shorts' },
	playlists: { type: 'playlist' },
	live: { type: 'video', features: ['live'] },
}

/** The youtubei.js search filters for a result type (`live` is a feature of the video type). */
export function searchFilters(type: SearchType | null | undefined): Types.SearchFilters {
	return type ? FILTERS[type] : {}
}
