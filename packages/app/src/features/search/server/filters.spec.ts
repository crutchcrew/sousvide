import { describe, expect, it } from 'bun:test'

import {
	defaultFilters,
	fromYtParams,
	isFirstSearchPage,
	toYtParams,
	type SearchFilters,
} from './filters'

// Vectors from spec/invidious/search/yt_filters_spec.cr at 57cc097.
const vectors: [Partial<SearchFilters>, string][] = [
	[{ date: 'hour' }, 'EgIIAfABAQ%3D%3D'],
	[{ date: 'today' }, 'EgIIAvABAQ%3D%3D'],
	[{ date: 'week' }, 'EgIIA_ABAQ%3D%3D'],
	[{ date: 'month' }, 'EgIIBPABAQ%3D%3D'],
	[{ date: 'year' }, 'EgIIBfABAQ%3D%3D'],
	[{ type: 'video' }, 'EgIQAfABAQ%3D%3D'],
	[{ type: 'channel' }, 'EgIQAvABAQ%3D%3D'],
	[{ type: 'playlist' }, 'EgIQA_ABAQ%3D%3D'],
	[{ type: 'movie' }, 'EgIQBPABAQ%3D%3D'],
	[{ duration: 'short' }, 'EgIYAfABAQ%3D%3D'],
	[{ duration: 'medium' }, 'EgIYA_ABAQ%3D%3D'],
	[{ duration: 'long' }, 'EgIYAvABAQ%3D%3D'],
	[{ features: ['live'] }, 'EgJAAfABAQ%3D%3D'],
	[{ features: ['4k'] }, 'EgJwAfABAQ%3D%3D'],
	[{ features: ['hd'] }, 'EgIgAfABAQ%3D%3D'],
	[{ features: ['subtitles'] }, 'EgIoAfABAQ%3D%3D'],
	[{ features: ['commons'] }, 'EgIwAfABAQ%3D%3D'],
	[{ features: ['360'] }, 'EgJ4AfABAQ%3D%3D'],
	[{ features: ['vr180'] }, 'EgPQAQHwAQE%3D'],
	[{ features: ['3d'] }, 'EgI4AfABAQ%3D%3D'],
	[{ features: ['hdr'] }, 'EgPIAQHwAQE%3D'],
	[{ features: ['location'] }, 'EgO4AQHwAQE%3D'],
	[{ features: ['purchased'] }, 'EgJIAfABAQ%3D%3D'],
	[{ sort: 'relevance' }, '8AEB'],
	[{ sort: 'views' }, 'CAPwAQE%3D'],
]

describe('filters', () => {
	it.each(vectors)('encodes upstream filters %#', (filters, encoded) => {
		expect(toYtParams({ ...defaultFilters(), ...filters })).toBe(encoded)
	})

	it.each(vectors)('decodes upstream filters %#', (filters, encoded) => {
		expect(fromYtParams(encoded)).toEqual({ ...defaultFilters(), ...filters })
	})

	it.each([
		[2, 'SBTwAQE%3D'],
		[8, 'SIwB8AEB'],
	])('encodes page %s offset', (page, encoded) => {
		expect(toYtParams(defaultFilters(), page)).toBe(encoded)
	})

	it.each(['rating', 'date'] as const)('round trips legacy sort %s', (sort) => {
		const filters = { ...defaultFilters(), sort }
		expect(fromYtParams(toYtParams(filters))).toEqual(filters)
	})

	it('malformed protobuf falls back to defaults', () => {
		expect(fromYtParams('broken')).toEqual(defaultFilters())
	})

	it('malformed page tokens count as the first search page', () => {
		expect([isFirstSearchPage('%'), isFirstSearchPage('!!not base64!!')]).toEqual([true, true])
	})
})
