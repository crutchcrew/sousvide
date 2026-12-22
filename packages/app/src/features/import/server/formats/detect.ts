import type { JsonValue } from '#/lib/json'

import { TakeoutFormatError } from '../csv'
import { UnrecognizedFormatError } from '../format-errors'
import { record, rows, type ParsedExport } from './common'
import { parseFreeTube } from './freetube'
import { parseInvidious } from './invidious'
import { parseNewPipeDatabase, parseNewPipeSubscriptions } from './newpipe'
import { parseOpml } from './opml'
import { parseTubeHaus } from './tubehaus'
import { extractNewPipeDatabase } from './zip'

const SUPPORTED =
	'Unsupported export. Supported formats: TubeHaus backup JSON, Invidious JSON, NewPipe JSON or database ZIP, FreeTube profiles/playlists/history DB, and OPML.'

/** Detection uses bytes and document records; upload names and MIME types are irrelevant. */
export async function parseExport(bytes: Uint8Array, now = Date.now()): Promise<ParsedExport> {
	const prefix = new TextDecoder().decode(bytes.subarray(0, 16))

	if (prefix.startsWith('PK\u0003\u0004')) {
		const parsed = await parseNewPipeDatabase(extractNewPipeDatabase(bytes), now)

		return parsed
	}

	if (prefix === 'SQLite format 3\0') {
		const parsed = await parseNewPipeDatabase(bytes, now)

		return parsed
	}

	const content = new TextDecoder()
		.decode(bytes)
		.replace(/^\uFEFF/u, '')
		.trim()

	if (content.startsWith('<')) {
		return parseXmlExport(content)
	}

	const value = parseJson(content)

	const source = record(value)

	if (source.format === 'tubehaus-backup') {
		return parseTubeHaus(source, now)
	}

	const profile = Object.hasOwn(source, 'name') || Object.hasOwn(source, '_id')

	if (Object.hasOwn(source, 'app_version') && Array.isArray(source.subscriptions)) {
		return parseNewPipeSubscriptions(source)
	}

	if (
		Array.isArray(source.watch_history) ||
		(!profile &&
			Array.isArray(source.subscriptions) &&
			!rows(source.subscriptions).some((row) => Object.hasOwn(record(row), 'id'))) ||
		Array.isArray(source.playlists)
	) {
		return parseInvidious(source, now)
	}

	let documents =
		value === undefined
			? content
					.split(/\r?\n/u)
					.filter(Boolean)
					.map((line) => parseJson(line))
			: [value]

	if (Array.isArray(value)) {
		documents = value
	}

	const records = documents.map((entry) => record(entry))

	if (records.some((row) => Object.hasOwn(row, 'playlistName'))) {
		return parseFreeTube(documents, 'playlists', now)
	}

	if (records.some((row) => Object.hasOwn(row, 'videoId') && Object.hasOwn(row, 'timeWatched'))) {
		return parseFreeTube(documents, 'history', now)
	}

	if (records.some((row) => Array.isArray(row.subscriptions))) {
		return parseFreeTube(documents, 'profiles', now)
	}

	throw new UnrecognizedFormatError(SUPPORTED)
}

/**
 * Parses JSON text; format parsers still validate each field. `undefined` marks text that isn't
 * JSON, a value `JSON.parse` never returns.
 */
function parseJson(content: string): JsonValue | undefined {
	try {
		return JSON.parse(content)
	} catch {
		return undefined
	}
}

function parseXmlExport(content: string): ParsedExport {
	try {
		return parseOpml(content)
	} catch (error) {
		if (error instanceof TakeoutFormatError && error.message === 'Expected an OPML document') {
			throw new UnrecognizedFormatError(SUPPORTED)
		}

		throw error
	}
}
