import { describe, expect, it } from 'bun:test'

import {
	BASE_BUFFER_AHEAD_SECS,
	bufferAheadGoal,
	START_BUFFER_AHEAD_SECS,
	STOPPED_CLOCK,
	updatePlayingClock,
} from './buffer-goal'

describe('buffer-goal', () => {
	describe('updatePlayingClock', () => {
		it('counts nothing before the video plays', () => {
			expect(updatePlayingClock(STOPPED_CLOCK, { playing: false, now: 5000 })).toEqual(
				STOPPED_CLOCK,
			)
		})

		it('counts the time the video played until it paused', () => {
			const started = updatePlayingClock(STOPPED_CLOCK, { playing: true, now: 1000 })

			expect(updatePlayingClock(started, { playing: false, now: 31_000 })).toEqual({
				playedMs: 30_000,
				since: null,
				rate: 1,
			})
		})

		it('counts media time, so 10 s at 2x count 20 s', () => {
			const started = updatePlayingClock(STOPPED_CLOCK, { playing: true, now: 0, rate: 2 })

			expect(updatePlayingClock(started, { playing: false, now: 10_000 })).toMatchObject({
				playedMs: 20_000,
			})
		})

		it('counts each stretch at the rate it played at', () => {
			const slow = updatePlayingClock(STOPPED_CLOCK, { playing: true, now: 0, rate: 1 })
			const fast = updatePlayingClock(slow, { playing: true, now: 10_000, rate: 2 })

			expect(updatePlayingClock(fast, { playing: false, now: 15_000 })).toMatchObject({
				playedMs: 20_000,
			})
		})

		it('adds no paused time when the video plays again', () => {
			const started = updatePlayingClock(STOPPED_CLOCK, { playing: true, now: 0 })
			const paused = updatePlayingClock(started, { playing: false, now: 10_000 })
			const resumed = updatePlayingClock(paused, { playing: true, now: 70_000 })

			expect(updatePlayingClock(resumed, { playing: true, now: 75_000 })).toEqual({
				playedMs: 15_000,
				since: 75_000,
				rate: 1,
			})
		})
	})

	describe('bufferAheadGoal', () => {
		// A 4 Mbps variant on a connection twice as fast, two minutes without a stall: the goal may be raised.
		const stableState = {
			playingSecs: 0,
			hiddenCapped: false,
			bufferLimited: false,
			constrained: false,
			msSinceStall: 120_000,
			estimatedBandwidth: 8_000_000,
			streamBandwidth: 4_000_000,
		}

		describe('while it holds', () => {
			it('starts at 10 s before the video has played', () => {
				expect(bufferAheadGoal(stableState)).toBe(START_BUFFER_AHEAD_SECS)
			})

			it.each([{ playingSecs: 8 }, { playingSecs: 15.9 }])(
				'stays at 10 s after $playingSecs s played',
				({ playingSecs }) => {
					expect(bufferAheadGoal({ ...stableState, playingSecs })).toBe(START_BUFFER_AHEAD_SECS)
				},
			)
		})

		describe('while it grows', () => {
			it.each([
				{ playingSecs: 16, goal: 11 },
				{ playingSecs: 25, goal: 20 },
				{ playingSecs: 45.7, goal: 40 },
				{ playingSecs: 124, goal: 119 },
			])('is 10 s plus the seconds played past 15 s ($playingSecs s)', ({ playingSecs, goal }) => {
				expect(bufferAheadGoal({ ...stableState, playingSecs })).toBe(goal)
			})

			it("isn't raised before it reaches 120 s, even on a stable connection", () => {
				expect(bufferAheadGoal({ ...stableState, playingSecs: 110 })).toBe(105)
			})

			it.each([
				{ hold: 'the hidden cap', change: { hiddenCapped: true } },
				{ hold: 'a quota error', change: { bufferLimited: true } },
				{ hold: 'a constrained connection', change: { constrained: true } },
				{ hold: 'a stall in the last minute', change: { msSinceStall: 59_000 } },
			])('keeps growing under $hold, which only holds the raise', ({ change }) => {
				expect(bufferAheadGoal({ ...stableState, playingSecs: 50, ...change })).toBe(45)
			})
		})

		describe('once grown', () => {
			it('stops at 120 s without a stable connection', () => {
				expect(
					bufferAheadGoal({ ...stableState, playingSecs: 600, estimatedBandwidth: 5_000_000 }),
				).toBe(BASE_BUFFER_AHEAD_SECS)
			})

			it.each([
				{ streamBandwidth: 4_000_000, goal: 300 },
				{ streamBandwidth: 1_000_000, goal: 600 },
				{ streamBandwidth: 20_000_000, goal: 120 },
			])(
				'is raised to fill about 150 MB of a $streamBandwidth bps variant',
				({ streamBandwidth, goal }) => {
					expect(
						bufferAheadGoal({
							...stableState,
							playingSecs: 300,
							streamBandwidth,
							estimatedBandwidth: 2 * streamBandwidth,
						}),
					).toBe(goal)
				},
			)

			it.each([
				{ hold: 'the hidden cap', change: { hiddenCapped: true } },
				{ hold: 'a quota error', change: { bufferLimited: true } },
				{ hold: 'a constrained connection', change: { constrained: true } },
				{ hold: 'a stall in the last minute', change: { msSinceStall: 59_000 } },
				{ hold: 'an unknown variant', change: { streamBandwidth: 0 } },
			])('is held at 120 s by $hold', ({ change }) => {
				expect(bufferAheadGoal({ ...stableState, playingSecs: 300, ...change })).toBe(
					BASE_BUFFER_AHEAD_SECS,
				)
			})
		})
	})
})
