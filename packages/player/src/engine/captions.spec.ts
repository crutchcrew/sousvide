import { describe, expect, it } from 'bun:test'

import { transcriptCueFactory, transcriptTrackFactory } from '../../tests/factories/transcript'
import {
	anchorFor,
	captionPlacement,
	captionSpans,
	clampBox,
	DEFAULT_CAPTION_ANCHOR,
	linesAt,
	pictureBox,
	trackLabel,
} from './captions'

const englishTrack = transcriptTrackFactory.build()

function percent(value = ''): number {
	return Number(value.replace('%', '')) / 100
}

describe('captions', () => {
	describe('pictureBox', () => {
		it('fills an area of the same aspect ratio', () => {
			expect(pictureBox(1280, 720, 16 / 9)).toEqual({ left: 0, top: 0, width: 1280, height: 720 })
		})

		it('centers a narrower picture between the side bars', () => {
			expect(pictureBox(1280, 720, 4 / 3)).toEqual({ left: 160, top: 0, width: 960, height: 720 })
		})

		it('centers a wider picture between the top and bottom bars', () => {
			expect(pictureBox(1280, 800, 16 / 9)).toEqual({ left: 0, top: 40, width: 1280, height: 720 })
		})

		it.each([
			[0, 800, 16 / 9],
			[1280, 0, 16 / 9],
			[1280, 800, 0],
			[-1280, 800, 16 / 9],
			[1280, Infinity, 16 / 9],
			[1280, 800, Number.NaN],
		])('has no picture for an invalid area %d×%d or ratio %d', (width, height, ratio) => {
			expect(pictureBox(width, height, ratio)).toBeNull()
		})
	})

	describe('clampBox', () => {
		const picture = { width: 300, height: 200 }
		const size = { width: 60, height: 40 }

		it.each([
			[
				{ left: 30, top: 40 },
				{ left: 30, top: 40 },
			],
			[
				{ left: -20, top: 40 },
				{ left: 0, top: 40 },
			],
			[
				{ left: 250, top: 40 },
				{ left: 240, top: 40 },
			],
			[
				{ left: 30, top: -20 },
				{ left: 30, top: 0 },
			],
			[
				{ left: 30, top: 180 },
				{ left: 30, top: 160 },
			],
		])('clamps %p to %p without resizing', (start, end) => {
			expect(clampBox({ ...start, ...size }, picture)).toEqual({ ...end, ...size })
		})

		it('pins an oversized block to the start of each overflowing axis', () => {
			expect(clampBox({ left: 20, top: 40, width: 350, height: 40 }, picture)).toEqual({
				left: 0,
				top: 40,
				width: 350,
				height: 40,
			})
			expect(clampBox({ left: 20, top: 40, width: 60, height: 240 }, picture)).toEqual({
				left: 20,
				top: 0,
				width: 60,
				height: 240,
			})
		})
	})

	describe('anchorFor', () => {
		const picture = { width: 300, height: 150 }
		const size = { width: 60, height: 30 }

		const cells = [
			['left', 'top', { left: 30, top: 15, x: 10, y: 10 }],
			['center', 'top', { left: 120, top: 15, x: 50, y: 10 }],
			['right', 'top', { left: 210, top: 15, x: 10, y: 10 }],
			['left', 'middle', { left: 30, top: 60, x: 10, y: 50 }],
			['center', 'middle', { left: 120, top: 60, x: 50, y: 50 }],
			['right', 'middle', { left: 210, top: 60, x: 10, y: 50 }],
			['left', 'bottom', { left: 30, top: 105, x: 10, y: 10 }],
			['center', 'bottom', { left: 120, top: 105, x: 50, y: 10 }],
			['right', 'bottom', { left: 210, top: 105, x: 10, y: 10 }],
		] as const

		it.each(cells)('anchors the %s %s cell', (column, row, { left, top, x, y }) => {
			const anchor = anchorFor({ left, top, ...size }, picture)

			expect(anchor.column).toBe(column)
			expect(anchor.row).toBe(row)
			expect(anchor.x).toBeCloseTo(x)
			expect(anchor.y).toBeCloseTo(y)
		})

		it.each([
			[70, 35],
			[170, 85],
		])('anchors a center on a third boundary (%d, %d) to the middle cell', (left, top) => {
			expect(anchorFor({ left, top, ...size }, picture)).toMatchObject({
				column: 'center',
				row: 'middle',
			})
		})

		it('gives the default anchor to a bottom-center block flush with the bottom', () => {
			expect(anchorFor({ left: 120, top: 120, ...size }, picture)).toEqual(DEFAULT_CAPTION_ANCHOR)
		})

		it.each(cells)('recreates the block position in the %s %s cell', (_, __, { left, top }) => {
			const anchor = anchorFor({ left, top, ...size }, picture)
			const placement = captionPlacement(anchor)
			const [translateX, translateY] = placement.translate.split(' ')

			const placedLeft =
				placement.left === undefined
					? (1 - percent(placement.right)) * picture.width - size.width
					: percent(placement.left) * picture.width

			const placedTop =
				placement.top === undefined
					? (1 - percent(placement.bottom?.slice('max('.length).split(',')[0])) * picture.height -
						size.height
					: percent(placement.top) * picture.height

			expect(placedLeft + percent(translateX) * size.width).toBeCloseTo(left)
			expect(placedTop + percent(translateY) * size.height).toBeCloseTo(top)
		})
	})

	describe('captionPlacement', () => {
		it('centers the default block above the floor with a gutter on both sides', () => {
			expect(captionPlacement(DEFAULT_CAPTION_ANCHOR)).toEqual({
				left: '50%',
				right: undefined,
				top: undefined,
				bottom: 'max(0%, var(--caption-floor))',
				translate: '-50% 0',
				maxWidth: 'min(calc(100% - 2 * var(--spacing-gutter)), 100%)',
				alignItems: 'center',
			})
		})

		it('keeps a top-left block aligned with its left and top edges', () => {
			expect(captionPlacement({ column: 'left', row: 'top', x: 30, y: 15 })).toEqual({
				left: '30%',
				right: undefined,
				top: '15%',
				bottom: undefined,
				translate: '0 0',
				maxWidth: 'calc(70% - var(--spacing-gutter))',
				alignItems: 'flex-start',
			})
		})

		it('centers a right-middle block vertically and aligns its lines on the right', () => {
			expect(captionPlacement({ column: 'right', row: 'middle', x: 10, y: 55 })).toEqual({
				left: undefined,
				right: '10%',
				top: '55%',
				bottom: undefined,
				translate: '0 -50%',
				maxWidth: 'calc(90% - var(--spacing-gutter))',
				alignItems: 'flex-end',
			})
		})

		it('limits the width of a centered block using the closer edge', () => {
			expect(captionPlacement({ column: 'center', row: 'middle', x: 20, y: 50 })).toMatchObject({
				translate: '-50% -50%',
				maxWidth: 'min(calc(100% - 2 * var(--spacing-gutter)), 40%)',
			})
		})

		it('keeps a wide centered block at full width when dragged against the left edge', () => {
			const picture = { width: 1280, height: 720 }
			const fullWidth = picture.width - 2 * 16
			const block = clampBox({ left: -100, top: 100, width: fullWidth, height: 40 }, picture)
			const { maxWidth } = captionPlacement(anchorFor(block, picture))
			const edgePercent = 97.5

			expect(maxWidth).toBe(`min(calc(100% - 2 * var(--spacing-gutter)), ${edgePercent}%)`)
			expect(Math.min(fullWidth, (edgePercent / 100) * picture.width)).toBe(block.width)
		})
	})

	describe('trackLabel', () => {
		it('is the name of a manual track', () => {
			expect(trackLabel(englishTrack)).toBe('English')
		})

		it('adds "(auto-generated)" to a speech-recognition track', () => {
			expect(trackLabel(transcriptTrackFactory.build({ kind: 'asr' }))).toBe(
				'English (auto-generated)',
			)
		})

		it('keeps a name that already says so', () => {
			const namedTrack = transcriptTrackFactory.build({
				kind: 'asr',
				name: 'English (auto-generated)',
			})

			expect(trackLabel(namedTrack)).toBe('English (auto-generated)')
		})
	})

	describe('linesAt', () => {
		const firstCue = transcriptCueFactory.build({ startMs: 1000, durationMs: 2000, text: 'first' })

		it('shows a cue from its start', () => {
			expect(linesAt([firstCue], 1)).toEqual(['first'])
		})

		it('shows nothing before a cue starts', () => {
			expect(linesAt([firstCue], 0.999)).toEqual([])
		})

		it('shows nothing from the moment a cue ends', () => {
			expect(linesAt([firstCue], 3)).toEqual([])
		})

		describe('with rolling cues that overlap', () => {
			const rollingCues = [
				transcriptCueFactory.build({ startMs: 0, durationMs: 6000, text: 'one' }),
				transcriptCueFactory.build({ startMs: 2000, durationMs: 6000, text: 'two' }),
				transcriptCueFactory.build({ startMs: 4000, durationMs: 6000, text: 'three' }),
			]

			it('shows both lines while two overlap, oldest first', () => {
				expect(linesAt(rollingCues, 3)).toEqual(['one', 'two'])
			})

			it('shows only the newest two while three overlap', () => {
				expect(linesAt(rollingCues, 5)).toEqual(['two', 'three'])
			})
		})
	})

	describe('captionSpans', () => {
		it('gives a cue its own stretch', () => {
			const cue = transcriptCueFactory.build({ startMs: 1000, durationMs: 2000, text: 'first' })

			expect(captionSpans([cue])).toEqual([{ start: 1, end: 3, lines: ['first'] }])
		})

		it('leaves a gap between cues that do not touch', () => {
			const cues = [
				transcriptCueFactory.build({ startMs: 0, durationMs: 1000, text: 'first' }),
				transcriptCueFactory.build({ startMs: 3000, durationMs: 1000, text: 'second' }),
			]

			expect(captionSpans(cues)).toEqual([
				{ start: 0, end: 1, lines: ['first'] },
				{ start: 3, end: 4, lines: ['second'] },
			])
		})

		it('splits rolling cues where the lines change, with the newest two in each stretch', () => {
			const rollingCues = [
				transcriptCueFactory.build({ startMs: 0, durationMs: 6000, text: 'one' }),
				transcriptCueFactory.build({ startMs: 2000, durationMs: 6000, text: 'two' }),
				transcriptCueFactory.build({ startMs: 4000, durationMs: 6000, text: 'three' }),
			]

			expect(captionSpans(rollingCues)).toEqual([
				{ start: 0, end: 2, lines: ['one'] },
				{ start: 2, end: 4, lines: ['one', 'two'] },
				{ start: 4, end: 6, lines: ['two', 'three'] },
				{ start: 6, end: 8, lines: ['two', 'three'] },
				{ start: 8, end: 10, lines: ['three'] },
			])
		})
	})
})
