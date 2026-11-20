import { describe, expect, it } from 'bun:test'

import { currentChapterIndex } from './chapters'

const chapters = [{ start: 0 }, { start: 30 }, { start: 90 }]

describe('currentChapterIndex', () => {
	it('finds the chapter containing the time', () => {
		expect(currentChapterIndex(chapters, 0)).toBe(0)
		expect(currentChapterIndex(chapters, 29.9)).toBe(0)
		expect(currentChapterIndex(chapters, 30)).toBe(1)
		expect(currentChapterIndex(chapters, 500)).toBe(2)
	})

	it('returns -1 without chapters or before the first one', () => {
		expect(currentChapterIndex([], 10)).toBe(-1)
		expect(currentChapterIndex([{ start: 5 }], 1)).toBe(-1)
	})
})
