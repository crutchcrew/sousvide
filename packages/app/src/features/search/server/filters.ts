/* Search protobuf fields from src/invidious/search/filters.cr at 57cc097. */
export interface SearchFilters {
	date: 'none' | 'hour' | 'today' | 'week' | 'month' | 'year'
	type: 'all' | 'video' | 'channel' | 'playlist' | 'movie' | 'show'
	duration: 'none' | 'short' | 'long' | 'medium'
	features: string[]
	sort: 'relevance' | 'rating' | 'date' | 'views'
}

export const dates = ['none', 'hour', 'today', 'week', 'month', 'year'] as const

export const types = ['all', 'video', 'channel', 'playlist', 'movie', 'show'] as const

export const durations = ['none', 'short', 'long', 'medium'] as const

export const sorts = ['relevance', 'rating', 'date', 'views'] as const

export const featureFields = new Map([
	['hd', 4],
	['subtitles', 5],
	['commons', 6],
	['3d', 7],
	['live', 8],
	['purchased', 9],
	['4k', 14],
	['360', 15],
	['location', 23],
	['hdr', 25],
	['vr180', 26],
])

export function defaultFilters(): SearchFilters {
	return { date: 'none', type: 'all', duration: 'none', features: [], sort: 'relevance' }
}

export function varint(value: number): number[] {
	const bytes: number[] = []
	let remaining = value

	while (remaining >= 128) {
		bytes.push((remaining % 128) + 128)
		remaining = Math.floor(remaining / 128)
	}

	bytes.push(remaining)

	return bytes
}

export function field(tag: number, value: number): number[] {
	return [...varint(tag * 8), ...varint(value)]
}

export function toYtParams(filters: SearchFilters, page = 1): string {
	const embedded: number[] = []

	for (const [tag, value] of [
		[1, dates.indexOf(filters.date)],
		[2, types.indexOf(filters.type)],
		[3, durations.indexOf(filters.duration)],
	]) {
		if (value > 0) {
			embedded.push(...field(tag, value))
		}
	}

	for (const [name, tag] of featureFields) {
		if (filters.features.includes(name)) {
			embedded.push(...field(tag, 1))
		}
	}

	const bytes = embedded.length > 0 ? [18, ...varint(embedded.length), ...embedded] : []

	if (filters.sort !== 'relevance') {
		bytes.push(...field(1, sorts.indexOf(filters.sort)))
	}

	if (page > 1) {
		bytes.push(...field(9, (page - 1) * 20))
	}

	bytes.push(...field(30, 1))

	return encodeURIComponent(new Uint8Array(bytes).toBase64({ alphabet: 'base64url' }))
}

interface ProtobufFields {
	values: Map<number, number>
	messages: Map<number, Uint8Array>
}

function readFields(bytes: Uint8Array): ProtobufFields {
	let offset = 0

	function read(): number {
		let value = 0
		let scale = 1

		while (offset < bytes.length && scale <= 2 ** 49) {
			const byte = bytes[offset]
			offset += 1
			value += (byte % 128) * scale

			if (byte < 128) {
				return value
			}

			scale *= 128
		}

		throw new Error('Invalid search protobuf')
	}

	const values = new Map<number, number>()
	const messages = new Map<number, Uint8Array>()

	while (offset < bytes.length) {
		const key = read()
		const tag = Math.floor(key / 8)

		if (key % 8 === 0) {
			values.set(tag, read())
		} else if (key % 8 === 2) {
			const length = read()

			if (offset + length > bytes.length) {
				throw new Error('Truncated search protobuf')
			}

			messages.set(tag, bytes.slice(offset, offset + length))
			offset += length
		} else {
			throw new Error('Unsupported search protobuf wire type')
		}
	}

	return { values, messages }
}

export function fromYtParams(sp: string): SearchFilters {
	const filters = defaultFilters()

	try {
		const fields = readFields(
			Uint8Array.fromBase64(decodeURIComponent(sp), { alphabet: 'base64url' }),
		)

		const embedded = readFields(fields.messages.get(2) ?? new Uint8Array()).values
		filters.date = dates[embedded.get(1) ?? 0] ?? 'none'
		filters.type = types[embedded.get(2) ?? 0] ?? 'all'
		filters.duration = durations[embedded.get(3) ?? 0] ?? 'none'
		filters.sort = sorts[fields.values.get(1) ?? 0] ?? 'relevance'
		filters.features = [...featureFields].flatMap(([name, tag]) =>
			embedded.get(tag) === 1 ? [name] : [],
		)
	} catch {
		return defaultFilters()
	}

	return filters
}

export function isFirstSearchPage(sp: string): boolean {
	try {
		const fields = readFields(
			Uint8Array.fromBase64(decodeURIComponent(sp), { alphabet: 'base64url' }),
		)

		return (fields.values.get(9) ?? 0) === 0
	} catch {
		/* Malformed tokens are treated as the first page, as fromYtParams falls back to defaults. */
		return true
	}
}
