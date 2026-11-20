import { describe, expect, it } from 'bun:test'

import {
	FAST_GOAL_SECS,
	liveRebufferingGoal,
	PATIENT_GOAL_SECS,
	rebufferingGoal,
} from './rebuffering'

describe('rebuffering', () => {
	describe('liveRebufferingGoal', () => {
		it('is null for a VOD', () => {
			expect(liveRebufferingGoal({ live: false, dash: true, segmentSecs: 5 })).toBeNull()
		})

		it.each([
			{ segmentSecs: 1, goal: 4 },
			{ segmentSecs: 5, goal: 5 },
		])('waits for a $segmentSecs s DASH segment, at least 4 s', ({ segmentSecs, goal }) => {
			expect(liveRebufferingGoal({ live: true, dash: true, segmentSecs })).toBe(goal)
		})

		it('resumes live HLS on the first append', () => {
			expect(liveRebufferingGoal({ live: true, dash: false, segmentSecs: 5 })).toBe(FAST_GOAL_SECS)
		})
	})

	describe('rebufferingGoal', () => {
		describe('for a VOD', () => {
			it('starts on the first append', () => {
				expect(
					rebufferingGoal({ liveGoal: null, started: false, seeking: false, bufferLimited: false }),
				).toBe(FAST_GOAL_SECS)
			})

			it('plays on the first append after a seek', () => {
				expect(
					rebufferingGoal({ liveGoal: null, started: true, seeking: true, bufferLimited: false }),
				).toBe(FAST_GOAL_SECS)
			})

			it('plays on the first append after a seek before playback started', () => {
				expect(
					rebufferingGoal({ liveGoal: null, started: false, seeking: true, bufferLimited: false }),
				).toBe(FAST_GOAL_SECS)
			})

			it('resumes on the first append after a quota error, which shrinks what Shaka buffers', () => {
				expect(
					rebufferingGoal({ liveGoal: null, started: true, seeking: false, bufferLimited: true }),
				).toBe(FAST_GOAL_SECS)
			})

			it('waits for the patient goal after a stall once playback started', () => {
				expect(
					rebufferingGoal({ liveGoal: null, started: true, seeking: false, bufferLimited: false }),
				).toBe(PATIENT_GOAL_SECS)
			})
		})

		describe('for a live stream', () => {
			it.each([
				{ started: false, seeking: false },
				{ started: true, seeking: false },
				{ started: true, seeking: true },
			])('keeps the load goal (started $started, seeking $seeking)', (state) => {
				expect(rebufferingGoal({ liveGoal: 5, bufferLimited: false, ...state })).toBe(5)
			})
		})
	})
})
