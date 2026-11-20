import {
	dates,
	defaultFilters,
	durations,
	featureFields,
	fromYtParams,
	sorts,
	types,
	type SearchFilters,
} from './filters'

export interface SearchQuery {
	query: string
	filters: SearchFilters
	page: number
	channelId?: string
}

function parseFeatures(raw: string[]): string[] {
	const aliases = new Map<string, string>(
		Object.entries({
			livestream: 'live',
			creative_commons: 'commons',
			cc: 'commons',
		}),
	)

	return [
		...new Set(
			raw
				.flatMap((value) => value.toLowerCase().split(','))
				.flatMap((value) => {
					const name = aliases.get(value) ?? value

					return featureFields.has(name) ? [name] : []
				}),
		),
	]
}

export function fromIvParams(params: URLSearchParams): SearchFilters {
	const date = params.get('date')?.toLowerCase()
	const type = params.get('type')?.toLowerCase()
	const duration = params.get('duration')?.toLowerCase()
	const sort = (params.get('sort') ?? params.get('sort_by'))?.toLowerCase()

	return {
		date: dates.find((value) => value === date) ?? 'none',
		type: types.find((value) => value === type) ?? 'all',
		duration: durations.find((value) => value === duration) ?? 'none',
		sort: sorts.find((value) => value === sort) ?? 'relevance',
		features: parseFeatures(params.getAll('features')),
	}
}

export function toIvParams(filters: SearchFilters): URLSearchParams {
	const params = new URLSearchParams()

	for (const key of ['date', 'type', 'duration', 'sort'] as const) {
		if (filters[key] !== defaultFilters()[key]) {
			params.set(key, filters[key])
		}
	}

	if (filters.features.length > 0) {
		params.set('features', filters.features.join(','))
	}

	return params
}

export function fromLegacyFilters(raw: string): SearchQuery {
	const params = new URLSearchParams()
	const words: string[] = []
	let channelId: string | null = null

	for (const word of raw.split(' ')) {
		const parts = word.split(':')
		const [key] = parts
		const value = parts.at(1)

		if (
			[
				'channel',
				'user',
				'type',
				'content_type',
				'date',
				'duration',
				'feature',
				'features',
				'sort',
				'subscriptions',
			].includes(key)
		) {
			if (value === undefined || parts.length !== 2) {
				continue
			}

			if (key === 'channel' || key === 'user') {
				channelId = value
			} else if (key !== 'subscriptions') {
				const name =
					new Map([
						['content_type', 'type'],
						['feature', 'features'],
					]).get(key) ?? key

				params.set(name, value)
			}
		} else {
			words.push(word)
		}
	}

	const result: SearchQuery = {
		query: words.join(' ').trim(),
		filters: fromIvParams(params),
		page: 1,
	}

	if (channelId !== null && channelId !== '') {
		result.channelId = channelId
	}

	return result
}

export function parseSearchQuery(params: URLSearchParams): SearchQuery {
	const raw = (params.get('q') ?? params.get('search_query') ?? '').trim().replace(/^\\/u, '')
	const requestedPage = params.get('page') ?? '1'

	const page =
		/^\d+$/u.test(requestedPage) &&
		Number.isSafeInteger(Number(requestedPage)) &&
		Number(requestedPage) >= 1
			? Number(requestedPage)
			: 1

	const sp = params.get('sp')

	if (sp !== null) {
		return { query: raw, filters: fromYtParams(sp), page }
	}

	const filters = fromIvParams(params)
	const isDefault = toIvParams(filters).size === 0
	const result: SearchQuery = isDefault ? fromLegacyFilters(raw) : { query: raw, filters, page }
	const channelId = params.get('channel') ?? result.channelId

	result.page = page

	if (channelId !== undefined && channelId !== '') {
		result.channelId = channelId
		result.filters = defaultFilters()
	}

	return result
}
