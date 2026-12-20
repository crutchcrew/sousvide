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
