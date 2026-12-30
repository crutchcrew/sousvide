import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime } from 'bun:test'

import { compose, update } from '../../tests/harness/compose'
import { engines } from '../../tests/harness/player-dom'
import { readVolume, writeVolume } from '../engine/storage'
import type { PlayerState } from './player.state'
import { SLEEP_GRACE_MS, sleepTimer } from './sleep-timer'
import { volumeFade } from './volume-fade'

const { flushSync, unmount } = await import('svelte')

const start = new Date('2026-11-16T22:00:00Z').getTime()

const MINUTE_MS = 60_000

/** `ms` after the timer was set. */
function after(ms: number): void {
	setSystemTime(new Date(start + ms))
}

describe('sleep timer', () => {
	const mounted: object[] = []

	beforeEach(() => {
		after(0)
		engines.length = 0
		localStorage.clear()
	})

	afterEach(async () => {
		sleepTimer.set(null)
		await Promise.all(mounted.splice(0).map(async (component) => unmount(component)))
		document.body.replaceChildren()
		setSystemTime()
	})

	/** A player that plays, with the timer's part in it. */
	async function playing() {
		const { promise, resolve } = Promise.withResolvers<PlayerState>()

		const composed = await compose(
			{
				sleepTimer: true,
				expose: resolve,
			},
			mounted,
		)

		const player = await promise
		const { video, target } = composed
		let paused = false

		Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })

		const pause = mock(() => {
			paused = true
			video.dispatchEvent(new Event('pause'))
		})

		video.pause = pause

		return {
			...composed,
			player,
			pause,
			play: () => {
				paused = false
				video.dispatchEvent(new Event('play'))
				flushSync()
			},
			notice: () => {
				flushSync()

				return target.querySelector('[role=status]')?.textContent.trim()
			},
		}
	}

	it('pauses at the deadline by the clock, says so, and is off after that', async () => {
		const { video, pause, notice, play } = await playing()
		sleepTimer.set(10)

		after(10 * MINUTE_MS - 1)
		update(video, 599)
		expect(pause).not.toHaveBeenCalled()

		after(10 * MINUTE_MS)
		update(video, 600)
		expect(pause).toHaveBeenCalledTimes(1)
		expect(notice()).toBe('Sleep timer ended')
		expect(sleepTimer.choice).toBeNull()

		play()
		after(20 * MINUTE_MS)
		update(video, 700)
		expect(pause).toHaveBeenCalledTimes(1)
	})

	it("says what's left", () => {
		expect(sleepTimer.hint('en')).toBe('Off')

		sleepTimer.set(30)
		expect(sleepTimer.hint('en')).toBe('30 min')
		expect(sleepTimer.hint('ru')).toBe('30 мин')

		after(7 * MINUTE_MS + 1)
		sleepTimer.check()
		expect(sleepTimer.hint('en')).toBe('23 min')

		after(30 * MINUTE_MS - 1)
		sleepTimer.check()
		expect(sleepTimer.hint('en')).toBe('1 min')

		sleepTimer.set('end')
		expect(sleepTimer.hint('en')).toBe('End of video')
	})

	it('starts over with another pick, and Off clears it', async () => {
		const { video, pause } = await playing()
		sleepTimer.set(10)
		after(5 * MINUTE_MS)
		sleepTimer.set(15)
		after(19 * MINUTE_MS)
		update(video, 600)
		expect(pause).not.toHaveBeenCalled()

		sleepTimer.set(null)
		after(60 * MINUTE_MS)
		update(video, 700)
		expect(pause).not.toHaveBeenCalled()
	})

	it.each([false, true])('stops at the end of the video with Loop %p', async (loop) => {
		const { video, player, notice } = await playing()
		player.setLoop(loop)
		sleepTimer.set('end')
		flushSync()
		expect(video.loop).toBe(false)

		video.dispatchEvent(new Event('ended'))
		expect(notice()).toBe('Sleep timer ended')
		expect(sleepTimer.choice).toBeNull()
		expect(video.loop).toBe(loop)
	})

	it('waits for a video that is still loading, which would start after a stop', async () => {
		const { video, pause, play } = await playing()
		const [engine] = engines
		sleepTimer.set(10)
		engine.loading = true
		// Shaka lets go of the last stream, which the engine reports as ready in the middle of a load.
		engine.events.onStatus?.('ready')

		after(10 * MINUTE_MS)
		update(video, 600)
		expect(sleepTimer.choice).toBe(10)

		engine.loading = false
		play()
		expect(pause).toHaveBeenCalledTimes(2)
		expect(sleepTimer.choice).toBeNull()
	})

	it('stops at the end of the video only once a switch that is still loading has started', async () => {
		const { video, pause, play, notice } = await playing()
		const [engine] = engines
		sleepTimer.set('end')
		engine.loading = true
		video.dispatchEvent(new Event('ended'))
		expect(notice()).toBe('')
		expect(sleepTimer.choice).toBe('end')

		// The new stream plays the last moments again.
		engine.loading = false
		play()
		expect(pause).toHaveBeenCalledTimes(2)
		expect(video.paused).toBe(true)
		expect(notice()).toBe('Sleep timer ended')
		expect(sleepTimer.choice).toBeNull()
	})

	it('stops for good after a failed load, which starts nothing', async () => {
		const { video, pause } = await playing()
		sleepTimer.set(10)
		engines[0]?.events.onStatus?.('error')

		after(10 * MINUTE_MS)
		update(video, 600)
		expect(pause).toHaveBeenCalledTimes(1)
		expect(engines[0]?.stayPaused).toHaveBeenCalledTimes(1)
		expect(sleepTimer.choice).toBeNull()
	})

	it.each([
		{ late: 'just before the next player', awake: true, ms: SLEEP_GRACE_MS - 1, stops: 1 },
		{ late: 'long before the next player', awake: true, ms: SLEEP_GRACE_MS, stops: 0 },
		{ late: 'in a suspended advance', awake: false, ms: 10 * SLEEP_GRACE_MS, stops: 1 },
	])('a deadline that passes $late stops it $stops times', ({ awake, ms, stops }) => {
		const ended = mock(() => true)
		const next = mock(() => true)

		const fade = mock((_remainingMs: number) => {
			// No volume to change.
		})

		sleepTimer.attach({ fade, stop: ended })
		sleepTimer.set(10)
		sleepTimer.handOver()

		if (awake) {
			after(10 * MINUTE_MS)
			sleepTimer.check()
		}

		after(10 * MINUTE_MS + ms)

		const detach = sleepTimer.attach({ fade, stop: next })

		expect(ended).not.toHaveBeenCalled()
		expect(next).toHaveBeenCalledTimes(stops)
		expect(sleepTimer.choice).toBeNull()
		detach()
	})

	it('drops a deadline that passes long after the viewer left the player', () => {
		const stop = mock(() => true)

		const fade = mock((_remainingMs: number) => {
			// No volume to change.
		})

		sleepTimer.attach({ fade, stop })()
		sleepTimer.set(10)
		after(10 * MINUTE_MS + SLEEP_GRACE_MS)

		const detach = sleepTimer.attach({ fade, stop })

		expect(stop).not.toHaveBeenCalled()
		expect(sleepTimer.choice).toBeNull()
		detach()
	})

	it('fades over the last 10 seconds and puts the volume back without saving it', async () => {
		writeVolume({ level: 0.8, muted: false })
		const { video, player, pause } = await playing()
		sleepTimer.set(10)

		after(10 * MINUTE_MS - 5000)
		update(video, 595)
		expect(video.volume).toBeCloseTo(0.4)
		player.toggleMute()
		player.toggleMute()
		expect(readVolume()).toEqual({ level: 0.8, muted: false })

		after(10 * MINUTE_MS)
		update(video, 600)
		expect(pause).toHaveBeenCalledTimes(1)
		expect(video.volume).toBe(0.8)
	})

	it('puts the volume back when the timer is turned off during the fade', async () => {
		const { video } = await playing()
		sleepTimer.set(10)
		after(10 * MINUTE_MS - 5000)
		update(video, 595)

		sleepTimer.set(null)
		expect(video.volume).toBe(1)
	})

	it('fades from a volume the viewer picks on the way, and keeps it', () => {
		const video = { volume: 1, muted: false, paused: false }
		const fade = volumeFade(video)
		fade(6000)
		video.volume = 0.5
		fade(4000)
		expect(video.volume).toBe(0.5)
		fade(2000)
		expect(video.volume).toBe(0.25)
		fade(Number.POSITIVE_INFINITY)
		expect(video.volume).toBe(0.5)
	})

	it('leaves a muted video alone', () => {
		const video = { volume: 1, muted: true, paused: false }
		const fade = volumeFade(video)
		fade(1000)
		expect(video.volume).toBe(1)
	})

	it('gives up where the volume goes back by itself, as on iOS', () => {
		const video = { volume: 1, muted: false, paused: false }
		const fade = volumeFade(video)
		fade(9000)
		video.volume = 1
		fade(8000)
		fade(1000)
		expect(video.volume).toBe(1)
	})
})
