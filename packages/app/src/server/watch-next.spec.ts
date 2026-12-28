import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import nextLive from '#tests/fixtures/live-chat/next-live.json'
import nextReplay from '#tests/fixtures/live-chat/next-replay.json'

import * as cache from './cache'
import type { JsonObject } from './video-document-types'
import {
	getWatchNext,
	parseChapters,
	parseLikeCount,
	parseWatchNext,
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

/** Ten markers of 2 s from 0:00, the highest at 0:06, as `/next` sends them: times are strings. */
const heatMarkers = Array.from({ length: 10 }, (_, index) => ({
	startMillis: `${index * 2000}`,
	durationMillis: '2000',
	intensityScoreNormalized: index === 3 ? 1 : index / 20,
}))

function decoration(start: number, end: number) {
	return {
		visibleTimeRangeStartMillis: start,
		visibleTimeRangeEndMillis: end,
		decorationTimeMillis: start,
		label: { runs: [{ text: 'Most replayed' }] },
		icon: 'UNKNOWN',
	}
}

/** A `/next` response with one `macroMarkersListEntity` mutation. */
function nextWithMarkers(markers: JsonObject[], markerType = 'MARKER_TYPE_HEATMAP') {
	return {
		contents: { videoPrimaryInfoRenderer: {} },
		frameworkUpdates: {
			entityBatchUpdate: {
				mutations: [
					{
						payload: {
							macroMarkersListEntity: {
								key: 'markers',
								externalVideoId: 'heatmapAAAA',
								markersList: {
									markerType,
									markers,
									markersMetadata: {
										heatmapMetadata: { maxHeightDp: 40, minHeightDp: 4 },
									},
									markersDecoration: {
										timedMarkerDecorations: [decoration(14_000, 18_000), decoration(4000, 10_000)],
									},
								},
							},
						},
					},
				],
			},
		},
	}
}

describe('watch-next', () => {
	describe('parseWatchNext', () => {
		it('reads the heatmap by start time, in seconds, with the range around its highest marker', () => {
			const { heatmap } = parseWatchNext(nextWithMarkers(heatMarkers.toReversed()))

			expect(heatmap).toEqual({
				start: 0,
				end: 20,
				peak: { start: 4, end: 10 },
				markers: [0, 0.05, 0.1, 1, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45].map((intensity, index) => ({
					start: index * 2,
					intensity,
				})),
			})
		})

		it('has no heatmap without the mutation, or with markers of another type', () => {
			expect(parseWatchNext({ contents: { videoPrimaryInfoRenderer: {} } }).heatmap).toBeNull()
			expect(
				parseWatchNext(nextWithMarkers(heatMarkers, 'MARKER_TYPE_TIMESTAMPS')).heatmap,
			).toBeNull()
		})

		it.each([
			['fewer than 10 markers', heatMarkers.slice(1)],
			[
				'a zero span',
				heatMarkers.map((heat) => ({ ...heat, startMillis: '0', durationMillis: '0' })),
			],
			['a time that is not a number', [...heatMarkers, { ...heatMarkers[0], startMillis: 'x' }]],
			['a missing intensity', [...heatMarkers, { startMillis: '20000', durationMillis: '2000' }]],
		])('has no heatmap with %s', (_, markers) => {
			expect(parseWatchNext(nextWithMarkers(markers)).heatmap).toBeNull()
		})
	})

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
				heatmap: null,
				chat: null,
			})

			expect(client).not.toHaveBeenCalled()
		})

		it.each([
			['20 minutes with a live chat, whose token dies with the stream', nextLive, 20],
			['6 hours with a replay', nextReplay, 6 * 60],
		])('keeps it for %s', (_, next, minutes) => {
			const prime = spyOn(cache, 'primeCached')

			primeWatchNext('primewatchB', next)

			expect(prime).toHaveBeenCalledWith(
				'video:watch-next:primewatchB',
				minutes * 60_000,
				expect.anything(),
			)
		})
	})
})
