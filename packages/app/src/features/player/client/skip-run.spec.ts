import { describe, expect, it } from 'bun:test'

import { MIN_SKIP_MOVE, nextSkipRun, shownSkipSeconds, type SkipRun } from './skip-run'

const activeBackRun: SkipRun = { side: 'back', seconds: 10, steps: 1, active: true }

describe('skip-run', () => {
	describe('nextSkipRun', () => {
		describe('without a previous run', () => {
			it('starts a run with the distance moved', () => {
				expect(nextSkipRun(null, 'forward', 10)).toEqual({
					side: 'forward',
					seconds: 10,
					steps: 1,
					active: true,
				})
			})

			it('stays null when the seek went nowhere', () => {
				expect(nextSkipRun(null, 'back', 0)).toBeNull()
			})
		})

		describe('on the same side while active', () => {
			it('adds the distance moved and counts the step', () => {
				expect(nextSkipRun(activeBackRun, 'back', 10)).toEqual({
					side: 'back',
					seconds: 20,
					steps: 2,
					active: true,
				})
			})

			it('adds only the real distance of a partial clamp', () => {
				const atThreeSeconds = nextSkipRun(null, 'back', 3)

				expect(atThreeSeconds).toEqual({ side: 'back', seconds: 3, steps: 1, active: true })
			})

			it('does not grow at the start or end of the video', () => {
				expect(nextSkipRun(activeBackRun, 'back', 0)).toBe(activeBackRun)
			})

			it('ignores movement below the threshold', () => {
				expect(nextSkipRun(activeBackRun, 'back', MIN_SKIP_MOVE / 2)).toBe(activeBackRun)
			})
		})

		describe('after a change of direction', () => {
			it('starts over on the new side', () => {
				expect(nextSkipRun(activeBackRun, 'forward', 10)).toEqual({
					side: 'forward',
					seconds: 10,
					steps: 2,
					active: true,
				})
			})
		})

		describe('after the run went idle', () => {
			it('starts over with the distance moved', () => {
				expect(nextSkipRun({ ...activeBackRun, active: false }, 'back', 10)).toEqual({
					side: 'back',
					seconds: 10,
					steps: 2,
					active: true,
				})
			})
		})
	})

	describe('shownSkipSeconds', () => {
		it('rounds the total to whole seconds', () => {
			expect(shownSkipSeconds({ ...activeBackRun, seconds: 20.4 })).toBe(20)
			expect(shownSkipSeconds({ ...activeBackRun, seconds: 19.6 })).toBe(20)
		})

		it('never shows 0', () => {
			expect(shownSkipSeconds({ ...activeBackRun, seconds: 0.2 })).toBe(1)
		})
	})
})
