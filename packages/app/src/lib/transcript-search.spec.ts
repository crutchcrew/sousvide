import { describe, expect, it } from 'bun:test'

import { cueSearch, markedParts } from './transcript-search'

const lines = [
	"so today we're going to talk about machine",
	'learning and how neural networks actually work',
	'first I want to thank our sponsor',
	'the cat sat on the mat for a while',
	'she said that the car was parked outside',
	"you'll receive an email once the café opens",
	'what is the difference between these two',
	'Привет всем, сегодня мы поговорим о нейросетях',
	'今日は機械学習について話します',
	'and that is the end of the video thanks for watching',
]

const cues = lines.map((text, index) => ({
	startMs: index * 2000,
	durationMs: 2000,
	text,
}))

const search = cueSearch(cues)

/** The matched lines' indexes and, for each, the marked words. */
function found(query: string): [number, string[]][] {
	return search(query).map(({ index, ranges }) => [
		index,
		ranges.map(([start, end]) => lines[index]?.slice(start, end) ?? ''),
	])
}

describe('transcript search', () => {
	describe('cueSearch', () => {
		it('finds a word and marks it', () => {
			expect(found('neural')).toEqual([[1, ['neural']]])
		})

		it.each([
			['recieve', 'receive'],
			['diffrence', 'difference'],
			['nural', 'neural'],
			['recxeive', 'receive'],
		])('forgives one typo: %p finds %p', (query, word) => {
			expect(found(query).flatMap(([, marked]) => marked)).toEqual([word])
		})

		it('ignores accents', () => {
			expect(found('cafe')).toEqual([[5, ['café']]])
		})

		it('takes the words of the query in any order', () => {
			expect(found('networks neural')).toEqual([[1, ['neural', 'networks']]])
		})

		it('finds a phrase split across two lines in the first of them', () => {
			expect(found('machine lerning')).toEqual([[0, ['machine']]])
			expect(found('learning machine')).toEqual([[0, ['machine']]])
		})

		it('does not list a line for a match only in the next one', () => {
			expect(found('learning').map(([index]) => index)).toEqual([1])
		})

		it('matches short words exactly', () => {
			expect(found('cat')).toEqual([[3, ['cat']]])
			expect(found('cot')).toEqual([])
		})

		it('needs every word of the query', () => {
			expect(found('neural sponsor')).toEqual([])
		})

		it('works in other scripts', () => {
			expect(found('нейросетьях')).toEqual([[7, ['нейросетях']]])
			expect(found('機械学習')).toEqual([[8, ['機械学習']]])
		})

		it('answers the lines in time order', () => {
			expect(found('the').map(([index]) => index)).toEqual([3, 4, 5, 6, 9])
		})

		it('finds nothing for a query without letters or digits', () => {
			expect(found('  ?! ')).toEqual([])
		})
	})

	describe('markedParts', () => {
		it('cuts the text around the marked ranges', () => {
			expect(markedParts('the cat sat', [[4, 7]])).toEqual([
				{ text: 'the ', marked: false },
				{ text: 'cat', marked: true },
				{ text: ' sat', marked: false },
			])
			expect(markedParts('cat', [[0, 3]])).toEqual([{ text: 'cat', marked: true }])
		})
	})
})
