import type { ParsedHistoryEntry } from './takeout'

export interface HistorySelection {
	keep: ParsedHistoryEntry[]
	/** New videos left out because the history is full. */
	capped: number
	/** Raw watch rows belonging to videos left out by the cap. */
	cappedRows: number
}

/**
 * Picks the entries of an import to store when a user's history may hold at most `cap` videos.
 * Videos already in the history are always updated (they add no rows). Of the new ones, the newest
 * fill whatever room is left and the rest are `capped`. Nothing already stored is ever removed.
 */
export function selectHistoryToStore(
	entries: ParsedHistoryEntry[],
	stored: Pick<ReadonlySet<string>, 'has' | 'size'>,
	cap: number,
): HistorySelection {
	const latest = new Map<string, ParsedHistoryEntry>()

	for (const entry of entries) {
		const seen = latest.get(entry.videoId)

		if (!seen || entry.watchedAt > seen.watchedAt) {
			latest.set(entry.videoId, entry)
		}
	}

	const known: ParsedHistoryEntry[] = []
	const fresh: ParsedHistoryEntry[] = []

	for (const entry of latest.values()) {
		;(stored.has(entry.videoId) ? known : fresh).push(entry)
	}

	fresh.sort((a, b) => b.watchedAt - a.watchedAt)
	const room = Math.max(0, cap - stored.size)

	const keep = [...known, ...fresh.slice(0, room)]
	const selected = new Set(keep.map(({ videoId }) => videoId))
	let cappedRows = 0

	for (const entry of entries) {
		if (!selected.has(entry.videoId)) {
			cappedRows += 1
		}
	}

	return { keep, capped: Math.max(0, fresh.length - room), cappedRows }
}
