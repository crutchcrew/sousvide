import { chunks } from '#/server/db/chunks'

/** Rows written at a time. */
const PAGE = 1000

/** A JSON array with a row per line; dates become ISO 8601 strings. */
export function* jsonArray(pages: Iterable<(object | string)[]>): Generator<string, undefined> {
	yield '['

	let separator = '\n'

	for (const page of pages) {
		if (page.length > 0) {
			yield separator + page.map((row) => JSON.stringify(row)).join(',\n')
			separator = ',\n'
		}
	}

	yield ']'
}

/** The same for rows that are already in memory. */
export function jsonRows(rows: (object | string)[]): Generator<string, undefined> {
	return jsonArray(chunks(rows, PAGE))
}
