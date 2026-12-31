import { type } from 'arktype'

import bundledCsv from '../data/aislist.csv?raw'
import { AISLIST_CSV_URL, CHANNEL_ID_PATTERN, MIN_CHANNELS } from './constants'

export { AISLIST_CSV_URL, CHANNEL_ID_PATTERN, MIN_CHANNELS } from './constants'

export interface AislistRow {
	/** The upstream entry verbatim: a handle (`@name`) or a bare channel id. */
	handle: string
	/** The resolved channel id, or null while the handle is unresolved. */
	channelId: string | null
}

/** Channel id → handle, for the channels whose id is known. The JSON list has no handles, so they are null. */
export type AislistChannels = Map<string, string | null>

export type AislistLoad =
	| { source: 'download'; channels: AislistChannels }
	| { source: 'bundled'; channels: AislistChannels; failure: Error }

const FETCH_TIMEOUT_MS = 30_000

const CSV_HEADER = 'handle,channelId'

const jsonList = type('string.json.parse').to({ channelIds: 'string[]' })

/*
 * Reads the two-column CSV. Handles and ids never contain commas or quotes, so a row that
 * doesn't split into exactly two plain cells, or whose second cell isn't empty or a channel
 * id, is malformed and skipped.
 */
export function parseCsv(text: string): AislistRow[] {
	const rows: AislistRow[] = []

	for (const raw of text.split(/\r?\n/u)) {
		const line = raw.trim()

		if (line === '' || line === CSV_HEADER) {
			continue
		}

		const cells = line.split(',')

		if (cells.length !== 2) {
			continue
		}

		const handle = cells[0]?.trim() ?? ''
		const channelId = cells[1]?.trim() ?? ''

		if (handle === '' || (channelId !== '' && !CHANNEL_ID_PATTERN.test(channelId))) {
			continue
		}

		rows.push({ handle, channelId: channelId === '' ? null : channelId })
	}

	return rows
}

export function toCsv(rows: AislistRow[]): string {
	const lines = rows.map((row) => `${row.handle},${row.channelId ?? ''}`)

	return `${[CSV_HEADER, ...lines].join('\n')}\n`
}

/** The channels of the JSON list the Worker publishes. Entries that aren't channel ids are skipped. */
function readJsonChannels(json: string): AislistChannels {
	const { channelIds } = jsonList.assert(json)

	return new Map(channelIds.flatMap((id) => (CHANNEL_ID_PATTERN.test(id) ? [[id, null]] : [])))
}

/** The resolved channels of a CSV; a channel listed twice keeps its first handle. */
function readCsvChannels(csv: string): AislistChannels {
	const channels: AislistChannels = new Map()

	for (const row of parseCsv(csv)) {
		if (row.channelId !== null && !channels.has(row.channelId)) {
			channels.set(row.channelId, row.handle)
		}
	}

	return channels
}

/**
 * The channels of a downloaded list, JSON or CSV. The body tells them apart: a CSV row starts with a
 * handle or a channel id, never with a brace.
 */
export function readChannels(list: string): AislistChannels {
	return list.trimStart().startsWith('{') ? readJsonChannels(list) : readCsvChannels(list)
}

/** The list committed with this package, bundled into whatever imports it. */
export function bundledAislist(): AislistChannels {
	return readChannels(bundledCsv)
}

async function download(
	fetchList: (url: string, init?: RequestInit) => Promise<Response>,
	url: string,
): Promise<AislistChannels> {
	const response = await fetchList(url, {
		headers: { accept: 'application/json, text/csv', 'user-agent': 'sousvide' },
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	})

	if (!response.ok) {
		await response.body?.cancel()

		throw new Error(`AiSList ${response.status}`)
	}

	const channels = readChannels(await response.text())

	if (channels.size < MIN_CHANNELS) {
		throw new Error(`AiSList of ${channels.size} channels is too short`)
	}

	return channels
}

/**
 * Downloads the list from `url`. A failed download, or one shorter than `MIN_CHANNELS`, throws,
 * unless `fallback` is set: then it returns the bundled list with the failure. An instance that
 * has no list yet sets `fallback`, so it filters before its first successful download.
 */
export async function loadAislist({
	url = AISLIST_CSV_URL,
	fetch: fetchList = fetch,
	fallback = false,
}: {
	url?: string
	fetch?: (url: string, init?: RequestInit) => Promise<Response>
	fallback?: boolean
} = {}): Promise<AislistLoad> {
	try {
		return { source: 'download', channels: await download(fetchList, url) }
	} catch (error) {
		if (!fallback) {
			throw error
		}

		const failure =
			error instanceof Error
				? error
				: new Error('the download threw a non-Error value', { cause: error })

		return { source: 'bundled', channels: bundledAislist(), failure }
	}
}
