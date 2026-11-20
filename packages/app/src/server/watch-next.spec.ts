import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import {
	getWatchNext,
	parseChapters,
	parseLikeCount,
	primeWatchNext,
	type ChapterMarker,
} from './watch-next'
import * as youtubeClient from './youtube'

function marker(key: string, starts: [string, number][]): ChapterMarker {
	return {
		marker_key: key,
		value: {
			chapters: starts.map(([title, ms]) => ({
				title: { toString: () => title },
				time_range_start_millis: ms,
			})),
		},
	}
}

describe('watch-next', () => {
	describe('parseChapters', () => {
		it('prefers creator chapters over auto chapters', () => {
			const creator = marker('DESCRIPTION_CHAPTERS', [
				['Intro', 0],
				['Main', 60_000],
			])

			const auto = marker('AUTO_CHAPTERS', [
				['A', 0],
				['B', 30_000],
				['C', 90_000],
			])

			expect(parseChapters([auto, creator])).toEqual([
				{ title: 'Intro', start: 0 },
				{ title: 'Main', start: 60 },
			])
		})

		it('falls back to auto chapters when creator chapters are unusable', () => {
			const creator = marker('DESCRIPTION_CHAPTERS', [['Only', 0]])

			const auto = marker('AUTO_CHAPTERS', [
				['A', 0],
				['B', 30_000],
			])

			expect(parseChapters([creator, auto])).toEqual([
				{ title: 'A', start: 0 },
				{ title: 'B', start: 30 },
			])
		})

		it('sorts and drops duplicate starts', () => {
			const creator = marker('DESCRIPTION_CHAPTERS', [
				['B', 30_000],
				['A', 0],
				['Dup', 30_500],
			])

			expect(parseChapters([creator])).toEqual([
				{ title: 'A', start: 0 },
				{ title: 'B', start: 30 },
			])
		})

		it('rejects lists whose first chapter is not at 0:00', () => {
			expect(
				parseChapters([
					marker('DESCRIPTION_CHAPTERS', [
						['A', 5000],
						['B', 30_000],
					]),
				]),
			).toEqual([])
		})

		it('rejects fewer than two chapters and missing maps', () => {
			expect(parseChapters([marker('DESCRIPTION_CHAPTERS', [['A', 0]])])).toEqual([])
			expect(parseChapters(null)).toEqual([])
			expect(parseChapters([{ marker_key: 'HEATMAP', value: {} }])).toEqual([])
		})
	})

	describe('parseLikeCount', () => {
		it('returns the count of the first button that has one', () => {
			expect(parseLikeCount([{}, { like_count: 1234 }, { like_count: 5 }])).toBe(1234)
		})

		it('returns null when no button has a count', () => {
			expect(parseLikeCount([{}])).toBeNull()
			expect(parseLikeCount([])).toBeNull()
		})

		it('returns null for a non-numeric count', () => {
			expect(parseLikeCount([{ like_count: Number.NaN }])).toBeNull()
		})

		it('keeps a real count of zero', () => {
			expect(parseLikeCount([{ like_count: 0 }])).toBe(0)
		})
	})

	describe('primeWatchNext', () => {
		afterEach(() => {
			mock.restore()
		})

		it('answers the next lookup from a response fetched for something else, without asking YouTube', async () => {
			const client = spyOn(youtubeClient, 'youtube')

			primeWatchNext('primewatchA', {
				contents: {
					videoPrimaryInfoRenderer: {
						badges: [
							{
								metadataBadgeRenderer: {
									style: 'BADGE_STYLE_TYPE_SIMPLE',
									icon: { iconType: 'INFO' },
								},
							},
						],
					},
				},
			})

			expect(await getWatchNext('primewatchA')).toEqual({
				chapters: [],
				likeCount: null,
				aiLabel: true,
			})

			expect(client).not.toHaveBeenCalled()
		})
	})
})
