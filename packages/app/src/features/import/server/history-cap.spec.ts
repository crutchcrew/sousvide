import { describe, expect, it } from 'bun:test'

import { selectHistoryToStore } from './history-cap'
import type { ParsedHistoryEntry } from './takeout'

function entry(videoId: string, watchedAt: number): ParsedHistoryEntry {
	return { videoId, watchedAt, title: null, channelId: null, channelTitle: null }
}

describe('selectHistoryToStore', () => {
	it('keeps everything under the cap', () => {
		const { keep, capped, cappedRows } = selectHistoryToStore(
			[entry('a', 1), entry('b', 2)],
			new Set(),
			10,
		)

		expect(keep).toHaveLength(2)
		expect(capped).toBe(0)
		expect(cappedRows).toBe(0)
	})

	it('past the cap keeps the newest new videos and counts the rest', () => {
		const entries = [entry('old', 1), entry('mid', 5), entry('new', 9), entry('newer', 10)]
		const { keep, capped, cappedRows } = selectHistoryToStore(entries, new Set(), 2)
		expect(keep.map((item) => item.videoId)).toEqual(['newer', 'new'])
		expect(capped).toBe(2)
		expect(cappedRows).toBe(2)
	})

	it('videos already stored are always updated and take no room', () => {
		const entries = [entry('stored', 1), entry('fresh-new', 9), entry('fresh-old', 2)]
		const { keep, capped, cappedRows } = selectHistoryToStore(entries, new Set(['stored', 'x']), 3)
		expect(keep.map((item) => item.videoId)).toEqual(['stored', 'fresh-new'])
		expect(capped).toBe(1)
		expect(cappedRows).toBe(1)
	})

	it('a full history takes no new videos', () => {
		const { keep, capped, cappedRows } = selectHistoryToStore(
			[entry('a', 1)],
			new Set(['x', 'y']),
			2,
		)

		expect(keep).toHaveLength(0)
		expect(capped).toBe(1)
		expect(cappedRows).toBe(1)
	})

	it('duplicates collapse to the latest watch before counting', () => {
		const { keep, capped, cappedRows } = selectHistoryToStore(
			[entry('a', 1), entry('a', 7)],
			new Set(),
			1,
		)

		expect(keep).toEqual([entry('a', 7)])
		expect(capped).toBe(0)
		expect(cappedRows).toBe(0)
	})

	it('excludes all three rows of a capped video and retains selected re-watches', () => {
		const entries = [
			entry('capped', 1),
			entry('capped', 2),
			entry('capped', 3),
			entry('selected', 7),
			entry('selected', 9),
			entry('stored', 4),
			entry('stored', 5),
		]

		const selection = selectHistoryToStore(entries, new Set(['stored']), 2)
		expect(selection).toEqual({
			keep: [entry('stored', 5), entry('selected', 9)],
			capped: 1,
			cappedRows: 3,
		})
	})
})
