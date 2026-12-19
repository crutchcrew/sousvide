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
			expect(autoSkipTarget([auto], 9.8, 10.1)).toBe(20)
		})

		it('jumps from a range that starts where playback stood', () => {
			expect(autoSkipTarget([auto], 10, 10.25)).toBe(20)
		})

		it('leaves a landing inside the range alone', () => {
			expect(autoSkipTarget([auto], 12, 12.25)).toBeNull()
			expect(autoSkipTarget([auto], Number.NaN, 12)).toBeNull()
		})

		it('ignores prompt ranges', () => {
			expect(autoSkipTarget([prompt], 29.9, 30.1)).toBeNull()
		})
	})
})
