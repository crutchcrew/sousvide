import { describe, expect, it } from 'bun:test'

import { autoSkipTarget, promptSkipAt, type SkipRange } from './skip-ranges'

const auto: SkipRange = { start: 10, end: 20, mode: 'auto' }

const prompt: SkipRange = { start: 30, end: 40, mode: 'prompt' }

describe('skip ranges', () => {
	describe('promptSkipAt', () => {
		it('finds the prompt range the playhead is in', () => {
			expect(promptSkipAt([auto, prompt], 35)).toBe(prompt)
		})

		it('ignores auto ranges and the end of a range', () => {
			expect(promptSkipAt([auto, prompt], 15)).toBeNull()
			expect(promptSkipAt([auto, prompt], 40)).toBeNull()
		})
	})

	describe('autoSkipTarget', () => {
		const longer: SkipRange = { ...auto, end: 30 }

		it.each([
			[[auto, longer], 30],
			[[longer, auto], 30],
			[[auto, { ...longer, start: 15 }], 30],
			[[auto, { ...auto, start: 15, end: 25 }, { ...auto, start: 24, end: 40 }], 40],
			[[{ ...auto, start: 24, end: 40 }, { ...auto, start: 15, end: 25 }, auto], 40],
			[[longer, { ...auto, start: 15 }], 30],
			[[auto, { ...longer, start: 20 }], 30],
			[[{ ...longer, start: 20 }, auto], 30],
			[[auto, { ...longer, start: 25 }], 20],
			[[auto, { ...prompt, start: 15 }], 20],
		] satisfies [SkipRange[], number][])('skips %j to %d', (ranges, end) => {
			expect(autoSkipTarget(ranges, { from: 9.8, to: 10.1 })).toBe(end)
		})

		it('respects a seek to the start or inside of one of several joined ranges', () => {
			const ranges = [auto, { ...longer, start: 15 }]

			expect(autoSkipTarget(ranges, { from: 10, to: 10.25, landedAt: 10 })).toBeNull()
			expect(autoSkipTarget(ranges, { from: 12, to: 12.25 })).toBeNull()
		})

		it.each([15, 20])(
			'skips the next range, from %d, after a seek inside the one before',
			(start) => {
				const ranges = [auto, { ...longer, start }]

				expect(autoSkipTarget(ranges, { from: start - 0.1, to: start + 0.1 })).toBe(30)
			},
		)

		it('plays on through a range nested in the one the viewer chose', () => {
			const ranges = [longer, { ...auto, start: 15 }]

			expect(autoSkipTarget(ranges, { from: 14.9, to: 15.1 })).toBeNull()
		})

		it('respects a seek to where two touching ranges meet', () => {
			const ranges = [auto, { ...longer, start: 20 }]

			expect(autoSkipTarget(ranges, { from: 20, to: 20.25, landedAt: 20 })).toBeNull()
		})

		it('jumps to the end when playback crosses the start', () => {
			expect(autoSkipTarget([auto], { from: 9.8, to: 10.1 })).toBe(20)
		})

		it('jumps from a range that starts where playback stood', () => {
			expect(autoSkipTarget([auto], { from: 10, to: 10.25 })).toBe(20)
		})

		it('leaves a landing inside the range alone', () => {
			expect(autoSkipTarget([auto], { from: 12, to: 12.25 })).toBeNull()
			expect(autoSkipTarget([auto], { from: Number.NaN, to: 12 })).toBeNull()
		})

		it('ignores prompt ranges', () => {
			expect(autoSkipTarget([prompt], { from: 29.9, to: 30.1 })).toBeNull()
		})
	})
})
