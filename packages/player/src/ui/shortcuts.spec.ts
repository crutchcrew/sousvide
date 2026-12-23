import { sleep } from 'bun'
import { afterEach, describe, expect, it } from 'bun:test'

import { compose, press, update } from '../../tests/harness/compose'

const { flushSync, tick, unmount } = await import('svelte')

describe('PLAYER_SHORTCUTS', () => {
	const mounted: object[] = []

	afterEach(async () => {
		await Promise.all(mounted.splice(0).map(async (component) => unmount(component)))
		document.body.innerHTML = ''
	})

	it('seeks with the letter, digit, Home and End keys', async () => {
		const { set, video } = await compose({}, mounted)

		// The fake engine's range is 0 to 100.
		for (const [key, time] of [
			['5', 50],
			['j', 40],
			['l', 50],
			['Home', 0],
			['End', 100],
		] as const) {
			press(key, { code: `Digit${key}` })
			expect(video.currentTime).toBe(time)
		}

		set({ promptSkip: true })
		flushSync()
		update(video, 12)
		press('l')
		expect(video.currentTime).toBe(40)
	})

	it('steps through the chapters, not the marked ranges', async () => {
		// Happy-dom reports the machine's own platform, and macOS takes Option for these.
		Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64', configurable: true })
		const { set, video } = await compose({}, mounted)

		press('ArrowRight', { ctrlKey: true })
		expect(video.currentTime).toBe(0)

		set({
			segments: [
				{ start: 0, end: 30 },
				{ start: 30, end: 60 },
				{ start: 35, end: 40, color: 'red' },
				{ start: 60, end: 100 },
			],
		})
		flushSync()
		update(video, 32)
		press('ArrowRight', { ctrlKey: true })
		expect(video.currentTime).toBe(60)
		press('ArrowRight', { ctrlKey: true })
		expect(video.currentTime).toBe(60)
		press('ArrowLeft', { ctrlKey: true })
		expect(video.currentTime).toBe(30)
	})

	it('steps one frame of the playing format, only while paused', async () => {
		const { video } = await compose({}, mounted)

		update(video, 10)
		press('.')
		expect(video.currentTime).toBeCloseTo(10.04)
		press(',')
		press(',')
		expect(video.currentTime).toBeCloseTo(9.96)

		Object.defineProperty(video, 'paused', { value: false })
		update(video, 10)
		press('.')
		expect(video.currentTime).toBe(10)
	})

	it('shows and announces what the speed, mute and captions keys change', async () => {
		const { target } = await compose({}, mounted)

		function announced() {
			return target.querySelector('[aria-live="polite"]')?.textContent
		}

		press('>')
		expect(announced()).toBe('Speed 1.25x')
		expect(target.querySelector('[data-active="true"]')?.textContent).toContain('1.25x')
		press('m')
		expect(announced()).toBe('Muted')
		press('m')
		expect(announced()).toBe('Unmuted')
		press('c')
		expect(announced()).toBe('Captions on, English')
		press('c')
		expect(announced()).toBe('Captions off')
	})

	it('takes back "Captions on" when the track fails to load', async () => {
		const { target } = await compose({}, mounted, async () => {
			throw new Error('no captions')
		})

		press('c')
		await tick()
		await sleep(0)
		flushSync()
		expect(target.querySelector('[aria-live="polite"]')?.textContent).toBe(
			'Captions failed to load',
		)
	})
})
