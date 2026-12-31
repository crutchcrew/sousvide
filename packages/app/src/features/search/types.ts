import type { Types } from 'youtubei.js'

/** The result-type chips of the search page; no type is "All". */
export const SEARCH_TYPES = ['videos', 'channels', 'shorts', 'playlists', 'live'] as const

export type SearchType = (typeof SEARCH_TYPES)[number]

export const SEARCH_DATES = ['today', 'week', 'month', 'year'] as const

export const SEARCH_DURATIONS = ['short', 'medium', 'long'] as const

/*
 * Relevance is no sort. YouTube has ignored sorting by date and by rating since January 2026, so
 * neither is here: https://github.com/iv-org/invidious/issues/5626
 */
export const SEARCH_SORTS = ['popularity'] as const

/** "Live" is a feature too, but the search page has it as a type. */
export const SEARCH_FEATURES = ['hd', '4k', 'subtitles'] as const

/** What the search page's URL narrows and orders the results by; null is "any". */
export interface SearchFilters {
	type: SearchType | null
	date: (typeof SEARCH_DATES)[number] | null
	duration: (typeof SEARCH_DURATIONS)[number] | null
	features: readonly (typeof SEARCH_FEATURES)[number][]
	sort: (typeof SEARCH_SORTS)[number] | null
}

export const NO_FILTERS: SearchFilters = {
	type: null,
	date: null,
	duration: null,
	features: [],
	sort: null,
}

const TYPES: Record<SearchType, Types.SearchFilters> = {
	videos: { type: 'video' },
	channels: { type: 'channel' },
	shorts: { type: 'shorts' },
	playlists: { type: 'playlist' },
	live: { type: 'video', features: ['live'] },
}

/* Not the Invidious API's lengths (`server/filters.ts`): YouTube replaced those codes with these. */
const DURATIONS = {
	short: 'under_three_mins',
	medium: 'three_to_twenty_mins',
	long: 'over_twenty_mins',
} as const

/** Whether YouTube takes a date, a duration and features with this type. Every type can be sorted. */
export function narrowsUploads(type: SearchType | null): boolean {
	return type === null || type === 'videos' || type === 'live'
}

/** The filters of another result type: the same ones, or only the order where it takes no others. */
export function withSearchType(filters: SearchFilters, type: SearchType | null): SearchFilters {
	return narrowsUploads(type) ? { ...filters, type } : { ...NO_FILTERS, type, sort: filters.sort }
}

/** How many filters are on besides the type, which has its own chips. */
export function activeFilterCount({ date, duration, features, sort }: SearchFilters): number {
	return [date, duration, sort].filter((value) => value !== null).length + features.length
}

/** The filters in a URL; null when it has an unknown value, or filters its type doesn't take. */
export function parseSearchFilters(params: URLSearchParams): SearchFilters | null {
	const unknown: string[] = []

	function pick<Value extends string>(options: readonly Value[], value: string | null) {
		// The filter form sends "any" as an empty value.
		const option = options.find((candidate) => candidate === value) ?? null

		if (option === null && value !== null && value !== '') {
			unknown.push(value)
		}

		return option
	}

	const filters: SearchFilters = {
		type: pick(SEARCH_TYPES, params.get('type')),
		date: pick(SEARCH_DATES, params.get('date')),
		duration: pick(SEARCH_DURATIONS, params.get('duration')),
		features: [
			...new Set(params.getAll('features').flatMap((value) => pick(SEARCH_FEATURES, value) ?? [])),
		],
		sort: pick(SEARCH_SORTS, params.get('sort')),
	}

	const narrowed = filters.date !== null || filters.duration !== null || filters.features.length > 0

	return unknown.length === 0 && (!narrowed || narrowsUploads(filters.type)) ? filters : null
}

/** The youtubei.js search filters (`live` is a feature of the video type). */
export function upstreamFilters(filters: SearchFilters): Types.SearchFilters {
	const base = filters.type === null ? {} : TYPES[filters.type]
	const features = [...(base.features ?? []), ...filters.features]

	return {
		...base,
		...(filters.date !== null && { upload_date: filters.date }),
		...(filters.duration !== null && { duration: DURATIONS[filters.duration] }),
		...(features.length > 0 && { features }),
		...(filters.sort !== null && { prioritize: filters.sort }),
	}
}
