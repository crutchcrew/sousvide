import { describe, expect, it } from 'bun:test'

import { preparedSegmentFactory } from '#tests/factories/prepared-segment'

import { evaluateSkip, INITIAL_SKIP_STATE } from './sponsorblock-skip'

describe('evaluateSkip', () => {
	describe('when playback enters a sponsor segment with the skip button on', () => {
		it('offers the skip', () => {
			const sponsorSegment = preparedSegmentFactory.build()

			const result = evaluateSkip({
				time: 31,
				duration: 600,
				segments: [sponsorSegment],
				muted: false,
				volume: 1,
				state: INITIAL_SKIP_STATE,
			})

			expect(result).toMatchObject({
				prompt: { segment: sponsorSegment, to: 60 },
			})
		})
	})

	describe('when the viewer seeks into the middle of a sponsor segment with the skip button on', () => {
		it('offers the skip', () => {
			const sponsorSegment = preparedSegmentFactory.build()

			const result = evaluateSkip({
				time: 45,
				duration: 600,
				segments: [sponsorSegment],
				muted: false,
				volume: 1,
				state: INITIAL_SKIP_STATE,
			})

			expect(result).toMatchObject({
				prompt: { segment: sponsorSegment, to: 60 },
			})
		})
	})
})
