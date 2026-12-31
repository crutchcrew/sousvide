import { describe, expect, it } from 'bun:test'

import type { Types } from 'youtubei.js'

import { NO_FILTERS, parseSearchFilters, upstreamFilters, withSearchType } from './types'

/** What a search page URL asks YouTube for; null when the page refuses it. */
function upstreamOf(search: string) {
	const filters = parseSearchFilters(new URLSearchParams(search))

	return filters && upstreamFilters(filters)
}

describe('search filters', () => {
	it.each<[string, Types.SearchFilters]>([
		['', {}],
		['type=videos', { type: 'video' }],
		['type=channels', { type: 'channel' }],
		['type=shorts', { type: 'shorts' }],
		['type=playlists', { type: 'playlist' }],
		['type=live', { type: 'video', features: ['live'] }],
		['date=today', { upload_date: 'today' }],
		['date=week', { upload_date: 'week' }],
		['date=month', { upload_date: 'month' }],
		['date=year', { upload_date: 'year' }],
		['duration=short', { duration: 'under_three_mins' }],
		['duration=medium', { duration: 'three_to_twenty_mins' }],
		['duration=long', { duration: 'over_twenty_mins' }],
		['features=hd&features=4k&features=subtitles', { features: ['hd', '4k', 'subtitles'] }],
		['features=hd&features=hd', { features: ['hd'] }],
		['sort=popularity', { prioritize: 'popularity' }],
		['type=live&features=4k', { type: 'video', features: ['live', '4k'] }],
		['type=shorts&sort=popularity', { type: 'shorts', prioritize: 'popularity' }],
		[
			'type=videos&date=week&duration=long&features=hd&sort=popularity',
			{
				type: 'video',
				upload_date: 'week',
				duration: 'over_twenty_mins',
				features: ['hd'],
				prioritize: 'popularity',
			},
		],
		// What the form sends when nothing is picked.
		['type=shorts&date=&duration=&sort=', { type: 'shorts' }],
	])('asks YouTube for %p', (search, upstream) => {
		expect(upstreamOf(search)).toEqual(upstream)
	})

	it.each([
		'type=movies',
		'date=hour',
		'duration=4',
		'features=hd&features=8k',
		// YouTube ignores both.
		'sort=date',
		'sort=rating',
		'type=shorts&duration=short',
		'type=channels&date=week',
		'type=playlists&features=hd',
	])('refuses %p', (search) => {
		expect(upstreamOf(search)).toBeNull()
	})

	it('keeps only the order for a type that takes no other filters', () => {
		const filters = {
			...NO_FILTERS,
			date: 'week',
			duration: 'long',
			features: ['hd'],
			sort: 'popularity',
		} as const

		expect(withSearchType(filters, 'live')).toEqual({ ...filters, type: 'live' })
		expect(withSearchType(filters, 'shorts')).toEqual({
			...NO_FILTERS,
			type: 'shorts',
			sort: 'popularity',
		})
	})
})
