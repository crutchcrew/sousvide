import { argv, file, sleep, write } from 'bun'
import path from 'node:path'

import { CHANNEL_ID_PATTERN, parseCsv, toCsv, type AislistRow } from '../src/index'

export const UPSTREAM_URL =
	'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist.txt'

export const MIRROR_URL =
	'https://raw.githubusercontent.com/theSiegs/aislist-channel-ids/main/lists/aislist_blocklist.csv'

// A truncated or empty upstream file must never wipe the committed list.
export const MIN_ENTRIES = 1000

export const DEFAULT_MAX_LOOKUPS = 300

const LOOKUP_GAP_MS = 250

// Consecutive failed lookups after which YouTube is assumed to be blocking this host for the run.
const GIVE_UP_AFTER = 5

const USER_AGENT =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

export interface UpdateDeps {
	fetch: (url: string, init?: RequestInit) => Promise<Response>
	now: () => number
	sleep: (ms: number) => Promise<void>
}

export interface UpdateSummary {
	entries: number
	resolved: number
	newlyResolved: number
	unresolved: number
	lookups: number
}

const defaultDeps: UpdateDeps = {
	fetch,
	now: () => Date.now(),
	sleep,
}

/** Reads the upstream blocklist: one entry per line, `!` comments and blank lines dropped, duplicates removed. */
function parseAislist(text: string): string[] {
	const entries = new Set<string>()

	for (const raw of text.split(/\r?\n/u)) {
		const line = raw.trim()

		if (line === '' || line.startsWith('!')) {
			continue
		}

		entries.add(line)
	}

	return [...entries]
}

async function fetchText(deps: UpdateDeps, url: string, init: RequestInit = {}): Promise<string> {
	const response = await deps.fetch(url, { ...init, signal: AbortSignal.timeout(30_000) })

	if (!response.ok) {
		throw new Error(`${url} answered ${response.status}`)
	}

	return response.text()
}

/** Pulls the channel id out of a YouTube channel page: the canonical link first, then the page data. */
export function extractChannelId(html: string): string | null {
	const canonical =
		/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(?<id>UC[\w-]{22})"/u.exec(
			html,
		)

	const embedded = /"channelId":"(?<id>UC[\w-]{22})"/u.exec(html)

	return canonical?.groups?.id ?? embedded?.groups?.id ?? null
}

type Lookup = { kind: 'found'; channelId: string } | { kind: 'gone' } | { kind: 'failed' }

/*
 * A 404 means the channel no longer exists, which says nothing about whether YouTube is blocking us.
 * Anything else without an id (a consent page, a 429, a timeout) counts as a failed lookup.
 */
async function lookupHandle(deps: UpdateDeps, handle: string): Promise<Lookup> {
	try {
		const response = await deps.fetch(`https://www.youtube.com/${handle}`, {
			headers: {
				'User-Agent': USER_AGENT,
				'Accept-Language': 'en',
				// Skips the EU consent interstitial, which has no channel markup.
				Cookie: 'SOCS=CAI',
			},
			signal: AbortSignal.timeout(15_000),
		})

		if (response.status === 404) {
			return { kind: 'gone' }
		}

		const channelId = response.ok ? extractChannelId(await response.text()) : null

		return channelId === null ? { kind: 'failed' } : { kind: 'found', channelId }
	} catch {
		return { kind: 'failed' }
	}
}

async function loadMirror(deps: UpdateDeps): Promise<Map<string, string>> {
	try {
		const text = await fetchText(deps, MIRROR_URL, { headers: { Accept: 'text/csv' } })

		// The mirror's header is `handle,channel_id`; parseCsv skips it as malformed.
		return new Map(
			parseCsv(text).flatMap((row) =>
				row.channelId === null ? [] : [[row.handle.toLowerCase(), row.channelId] as const],
			),
		)
	} catch {
		// The mirror only saves lookups; its absence is not fatal.
		return new Map()
	}
}

/**
 * Builds the next CSV from the upstream list. Each entry resolves, first hit wins, through: a bare
 * channel id, the existing CSV row, the mirror, then a capped number of YouTube lookups.
 */
export async function updateAislist(
	existingCsv: string,
	{
		maxLookups = DEFAULT_MAX_LOOKUPS,
		deps = defaultDeps,
	}: { maxLookups?: number; deps?: UpdateDeps } = {},
): Promise<{ csv: string; summary: UpdateSummary }> {
	const entries = parseAislist(await fetchText(deps, UPSTREAM_URL))

	if (entries.length < MIN_ENTRIES) {
		throw new Error(`upstream list has ${entries.length} entries, expected at least ${MIN_ENTRIES}`)
	}

	const known = new Map(
		parseCsv(existingCsv).flatMap((row) =>
			row.channelId === null ? [] : [[row.handle, row.channelId] as const],
		),
	)

	const mirror = await loadMirror(deps)

	let lookups = 0
	let failures = 0
	let lastLookupAt = Number.NEGATIVE_INFINITY
	let newlyResolved = 0
	const rows: AislistRow[] = []

	for (const handle of entries) {
		const free = CHANNEL_ID_PATTERN.test(handle) ? handle : (known.get(handle) ?? null)

		if (free !== null) {
			rows.push({ handle, channelId: free })
			continue
		}

		let channelId = mirror.get(handle.toLowerCase()) ?? null

		if (channelId === null && lookups < maxLookups && failures < GIVE_UP_AFTER) {
			const wait = lastLookupAt + LOOKUP_GAP_MS - deps.now()

			if (wait > 0) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Lookups are paced one at a time on purpose.
				await deps.sleep(wait)
			}

			lookups += 1
			// oxlint-disable-next-line eslint/no-await-in-loop -- Lookups are paced one at a time on purpose.
			const lookup = await lookupHandle(deps, handle)
			lastLookupAt = deps.now()
			failures = lookup.kind === 'failed' ? failures + 1 : 0
			channelId = lookup.kind === 'found' ? lookup.channelId : null
		}

		if (channelId !== null) {
			newlyResolved += 1
		}

		rows.push({ handle, channelId })
	}

	const resolved = rows.filter((row) => row.channelId !== null).length

	return {
		csv: toCsv(rows),
		summary: {
			entries: rows.length,
			resolved,
			newlyResolved,
			unresolved: rows.length - resolved,
			lookups,
		},
	}
}

export function formatSummary(summary: UpdateSummary): string {
	return `entries=${summary.entries} resolved=${summary.resolved} newly resolved=${summary.newlyResolved} unresolved=${summary.unresolved} lookups=${summary.lookups}`
}

function parseMaxLookups(args: string[]): number {
	const index = args.indexOf('--max-lookups')

	if (index === -1) {
		return DEFAULT_MAX_LOOKUPS
	}

	const value = Number(args[index + 1])

	if (!Number.isInteger(value) || value < 0) {
		throw new Error('--max-lookups needs a non-negative integer')
	}

	return value
}

if (import.meta.main) {
	const csvPath = path.join(import.meta.dir, '..', 'data', 'aislist.csv')
	const existing = file(csvPath)

	// The committed list is the one to refresh; a missing file means the path is wrong, not an empty list
	if (!(await existing.exists())) {
		throw new Error(`${csvPath} is missing`)
	}

	const existingCsv = await existing.text()

	const { csv, summary } = await updateAislist(existingCsv, {
		maxLookups: parseMaxLookups(argv.slice(2)),
	})

	await write(csvPath, csv)
	// oxlint-disable-next-line eslint/no-console -- The workflow reads this summary from the log.
	console.log(formatSummary(summary))
}
