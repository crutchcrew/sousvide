import { afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from 'bun:test'

import { startCountdown } from './retry-countdown'

describe('startCountdown', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it('reports the wait at once, then each second until 0', () => {
		const ticks: number[] = []

		startCountdown(3, (secondsLeft) => {
			ticks.push(secondsLeft)
		})
		vi.advanceTimersByTime(3000)

		expect(ticks).toEqual([3, 2, 1, 0])
	})

	it('stops ticking after 0', () => {
		const ticks: number[] = []

		startCountdown(1, (secondsLeft) => {
			ticks.push(secondsLeft)
		})
		vi.advanceTimersByTime(5000)

		expect(ticks).toEqual([1, 0])
	})

	it('is 0 at once without a wait', () => {
		const ticks: number[] = []

		startCountdown(null, (secondsLeft) => {
			ticks.push(secondsLeft)
		})
		vi.advanceTimersByTime(2000)

		expect(ticks).toEqual([0])
	})

	it('shows the time that really passed after a throttled interval', () => {
		const ticks: number[] = []

		startCountdown(30, (secondsLeft) => {
			ticks.push(secondsLeft)
		})
		setSystemTime(Date.now() + 20_000)
		vi.advanceTimersByTime(1000)

		expect(ticks.at(-1)).toBe(9)
	})

	it('stops when told to', () => {
		const ticks: number[] = []

		const stop = startCountdown(5, (secondsLeft) => {
			ticks.push(secondsLeft)
		})

		stop()
		vi.advanceTimersByTime(5000)

		expect(ticks).toEqual([5])
	})
})
