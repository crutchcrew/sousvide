import { describe, expect, it } from 'bun:test'

import { dates, defaultFilters, durations, featureFields, sorts, types } from './filters'
import { fromIvParams, fromLegacyFilters, parseSearchQuery, toIvParams } from './query'

for (const [key, values] of Object.entries({
	date: dates,
	type: types,
	duration: durations,
	sort: sorts,
})) {
	it.each(values)(`legacy ${key}:%s`, (value) => {
		expect(fromLegacyFilters(`test ${key}:${value} request`)).toEqual({
			query: 'test request',
			filters: { ...defaultFilters(), [key]: value },
			page: 1,
		})
	})
	it.each(values)(`URL ${key}=%s and encode`, (value) => {
		const filters = { ...defaultFilters(), [key]: value }
		expect(fromIvParams(new URLSearchParams(`${key}=${value}`))).toEqual(filters)
		expect(fromIvParams(toIvParams(filters))).toEqual(filters)
	})
}

describe('query', () => {
	it.each([...featureFields.keys()])('feature %s legacy and URL roundtrip', (feature) => {
		const filters = { ...defaultFilters(), features: [feature] }
		expect(fromLegacyFilters(`test feature:${feature}`)).toEqual({
			query: 'test',
			filters,
			page: 1,
		})
		expect(fromIvParams(toIvParams(filters))).toEqual(filters)
	})

	it.each([
		['test channel:UC123456 request', 'test request', 'UC123456'],
		['user:LinusTechTips broke something (again)', 'broke something (again)', 'LinusTechTips'],
	])('channel legacy %s', (query, text, channelId) => {
		expect(fromLegacyFilters(query)).toEqual({
			query: text,
			filters: defaultFilters(),
			page: 1,
			channelId,
		})
	})

	it.each([
		['I like content_type:video', 'I like', { type: 'video' as const }],
		['This features:vr180,cc,hdr :o', 'This :o', { features: ['vr180', 'commons', 'hdr'] }],
		['enable subscriptions:true', 'enable', {}],
		['duration:I sort:like type:cleaning features:stuff date:up!', '', {}],
		['to:be or:not to:be', 'to:be or:not to:be', {}],
	])('legacy filters %s', (query, text, filters) => {
		expect(fromLegacyFilters(query)).toEqual({
			query: text,
			filters: { ...defaultFilters(), ...filters },
			page: 1,
		})
	})

	it.each(['features=vr180%2Ccc%2Chdr', 'features=vr180&features=cc&features=hdr'])(
		'multiple features %s',
		(params) => {
			expect(fromIvParams(new URLSearchParams(params))).toEqual({
				...defaultFilters(),
				features: ['vr180', 'commons', 'hdr'],
			})
		},
	)

	it('junk URL keys and sort precedence', () => {
		expect(
			fromIvParams(new URLSearchParams('foo=bar&sort=views&sort_by=date&answer=42&type=Channel')),
		).toEqual({ ...defaultFilters(), sort: 'views', type: 'channel' })
	})

	it.each(['q', 'search_query'])('query alias %s parses URL filters', (key) => {
		expect(
			parseSearchQuery(new URLSearchParams(`${key}=What+is+Love+10+hour&type=video&duration=long`)),
		).toEqual({
			query: 'What is Love 10 hour',
			filters: { ...defaultFilters(), type: 'video', duration: 'long' },
			page: 1,
		})
	})

	it.each(['q', 'search_query'])('query alias %s parses legacy filters', (key) => {
		expect(parseSearchQuery(new URLSearchParams(`${key}=Nyan+cat+duration:long`))).toEqual({
			query: 'Nyan cat',
			filters: { ...defaultFilters(), duration: 'long' },
			page: 1,
		})
	})

	it('nondefault URL filters take precedence over legacy parsing', () => {
		expect(
			parseSearchQuery(
				new URLSearchParams('q=Vamos+a+la+playa+duration:long&type=Video&date=year'),
			),
		).toEqual({
			query: 'Vamos a la playa duration:long',
			filters: { ...defaultFilters(), type: 'video', date: 'year' },
			page: 1,
		})
	})

	it.each(['q=thunderbolt+4&channel=UC123', 'q=channel:UC123+thunderbolt+4'])(
		'channel switch %s',
		(params) => {
			expect(parseSearchQuery(new URLSearchParams(params))).toEqual({
				query: 'thunderbolt 4',
				filters: defaultFilters(),
				page: 1,
				channelId: 'UC123',
			})
		},
	)

	it.each(['-1', '0', 'bad', '1.2', '9007199254740992'])('invalid page %s defaults', (page) => {
		expect(parseSearchQuery(new URLSearchParams(`q=test&page=${page}`)).page).toBe(1)
	})

	it('page, sp and ignored region', () => {
		expect(
			parseSearchQuery(new URLSearchParams('q=test&sp=EgIIA_ABAQ%253D%253D&page=3&region=GB')),
		).toEqual({ query: 'test', filters: { ...defaultFilters(), date: 'week' }, page: 3 })
	})

	it('sort_by compatibility', () => {
		expect(parseSearchQuery(new URLSearchParams('q=test&sort_by=date')).filters.sort).toBe('date')
	})
})
