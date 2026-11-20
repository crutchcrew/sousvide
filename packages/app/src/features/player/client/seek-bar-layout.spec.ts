import { describe, expect, it } from 'bun:test'

import { layoutSeekBar, pieceTitle, snapDistance, type LayoutChapter } from './seek-bar-layout'

const DURATION = 714.5

const snap = snapDistance(DURATION)

describe('seek bar layout', () => {
	describe('snapDistance', () => {
		it('is half a percent of the duration', () => {
			expect(snapDistance(1000)).toBe(5)
		})

		it('is at least one second', () => {
			expect(snapDistance(60)).toBe(1)
		})
	})

	describe('layoutSeekBar', () => {
		describe('runs', () => {
			it('joins overlapping segments at the end of the earlier one', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [
						{ category: 'sponsor', start: 10, end: 30 },
						{ category: 'intro', start: 25, end: 40 },
					],
				})

				expect(runs).toEqual([{ start: 10, end: 40, joins: [30] }])
			})

			it('joins touching segments at their shared edge', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [
						{ category: 'sponsor', start: 10, end: 30 },
						{ category: 'intro', start: 30, end: 40 },
					],
				})

				expect(runs).toEqual([{ start: 10, end: 40, joins: [30] }])
			})

			it('merges segments with a gap within the snap distance', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [
						{ category: 'sponsor', start: 10, end: 30 },
						{ category: 'intro', start: 30.8, end: 40 },
					],
				})

				expect(runs).toEqual([{ start: 10, end: 40, joins: [30.8] }])
			})

			it('keeps segments further apart than the snap distance separate', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [
						{ category: 'sponsor', start: 10, end: 30 },
						{ category: 'intro', start: 32, end: 40 },
					],
				})

				expect(runs).toEqual([
					{ start: 10, end: 30, joins: [] },
					{ start: 32, end: 40, joins: [] },
				])
			})

			it('ignores a segment inside the previous one', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [
						{ category: 'sponsor', start: 10, end: 40 },
						{ category: 'intro', start: 20, end: 30 },
					],
				})

				expect(runs).toEqual([{ start: 10, end: 40, joins: [] }])
			})

			it('clips segments to the video', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [{ category: 'outro', start: 90, end: 120 }],
				})

				expect(runs).toEqual([{ start: 90, end: 100, joins: [] }])
			})

			it('snaps a run starting within one snap of 0 to 0', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [{ category: 'intro', start: 0.5, end: 20 }],
				})

				expect(runs).toEqual([{ start: 0, end: 20, joins: [] }])
			})

			it('snaps a run ending within one snap of the duration to the duration', () => {
				const { runs } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [{ category: 'outro', start: 80, end: 99.6 }],
				})

				expect(runs).toEqual([{ start: 80, end: 100, joins: [] }])
			})
		})

		describe('gaps', () => {
			const chapters: LayoutChapter[] = [
				{ start: 0, title: 'Start' },
				{ start: 50, title: 'Middle' },
				{ start: 80, title: 'End' },
			]

			it('keeps a native boundary away from every run', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters,
					segments: [{ category: 'sponsor', start: 10, end: 20 }],
				})

				expect(gaps).toEqual([10, 20, 50, 80])
			})

			it('drops a native boundary inside a run', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters,
					segments: [{ category: 'sponsor', start: 40, end: 60 }],
				})

				expect(gaps).toEqual([40, 60, 80])
			})

			it('drops a native boundary within the snap distance of a run edge', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters,
					segments: [{ category: 'sponsor', start: 10, end: 49.5 }],
				})

				expect(gaps).toEqual([10, 49.5, 80])
			})

			it('keeps a native boundary beyond the snap distance of a run edge', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters,
					segments: [{ category: 'sponsor', start: 10, end: 48.5 }],
				})

				expect(gaps).toEqual([10, 48.5, 50, 80])
			})

			it('adds no gap where a run starts at 0 or ends at the duration', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [
						{ category: 'intro', start: 0, end: 10 },
						{ category: 'outro', start: 90, end: 100 },
					],
				})

				expect(gaps).toEqual([10, 90])
			})

			it('adds no gap where a run starts within one snap of 0', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [{ category: 'intro', start: 0.5, end: 20 }],
				})

				expect(gaps).toEqual([20])
			})

			it('adds no gap where a run ends within one snap of the duration', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [{ category: 'outro', start: 80, end: 99.6 }],
				})

				expect(gaps).toEqual([80])
			})

			it('drops a native boundary within the snap distance of the duration', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters: [
						{ start: 0, title: 'Start' },
						{ start: 99.5, title: 'Outro' },
					],
					segments: [{ category: 'sponsor', start: 10, end: 20 }],
				})

				expect(gaps).toEqual([10, 20])
			})

			it('adds a gap at every join', () => {
				const { gaps } = layoutSeekBar({
					duration: 100,
					chapters: [],
					segments: [
						{ category: 'sponsor', start: 10, end: 30 },
						{ category: 'intro', start: 30, end: 40 },
					],
				})

				expect(gaps).toEqual([10, 30, 40])
			})
		})

		describe('with a sponsor overlapping an intro', () => {
			const chapters: LayoutChapter[] = [
				{ start: 0, title: 'Intro' },
				{ start: 93, title: 'Setup' },
				{ start: 180, title: 'Build' },
			]

			const segments = [
				{ category: 'sponsor', start: 60.717, end: 82.128 },
				{ category: 'intro', start: 81.98, end: 90.976 },
			] as const

			it('draws one run joined at the sponsor end and collapses the nearby chapter', () => {
				const layout = layoutSeekBar({ duration: DURATION, chapters, segments })

				expect(layout).toMatchObject({
					runs: [{ start: 60.717, end: 90.976, joins: [82.128] }],
					gaps: [60.717, 82.128, 90.976, 180],
				})
			})

			it('keeps 93 within the snap distance of the run end', () => {
				expect(93 - 90.976).toBeLessThan(snap)
			})
		})
	})

	describe('pieceTitle', () => {
		const chapters: LayoutChapter[] = [
			{ start: 0, title: 'Start' },
			{ start: 50, title: 'Middle' },
		]

		const layout = layoutSeekBar({
			duration: 100,
			chapters,
			segments: [
				{ category: 'sponsor', start: 10, end: 30 },
				{ category: 'intro', start: 25, end: 40 },
			],
		})

		it('names the first piece before a join', () => {
			expect(pieceTitle(layout, chapters, 29.9)).toBe('Sponsor')
		})

		it('names the second piece from the join on', () => {
			expect(pieceTitle(layout, chapters, 30)).toBe('Intermission and intro')
		})

		it('names the native chapter outside every run', () => {
			expect(pieceTitle(layout, chapters, 60)).toBe('Middle')
		})

		it('is undefined outside every run when there are no chapters', () => {
			expect(pieceTitle(layout, [], 60)).toBeUndefined()
		})

		it('still names a segment when there are no chapters', () => {
			expect(pieceTitle(layout, [], 15)).toBe('Sponsor')
		})

		it('names the earlier segment in a gap shorter than a snap inside a run', () => {
			const sponsor = { category: 'sponsor', start: 10, end: 30 } as const
			const intro = { category: 'intro', start: 30.8, end: 40 } as const
			const gapped = layoutSeekBar({ duration: 100, chapters, segments: [sponsor, intro] })

			expect(pieceTitle(gapped, chapters, 30.4)).toBe('Sponsor')
		})
	})
})
