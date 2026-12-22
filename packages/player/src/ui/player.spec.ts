import { sleep } from 'bun'
import { afterEach, describe, expect, it, mock, vi } from 'bun:test'

import '../../tests/harness/player-dom'
import type { SetParts } from '../../tests/harness/composed-parts'
import { fakeBackend } from '../engine/engine-backend-test-harness'

const { flushSync, mount, unmount, tick } = await import('svelte')

const { default: ComposedPlayer } = await import('../../tests/harness/composed-player.svelte')

/** Where the harness hands over its setter. */
interface Exposed {
	set?: SetParts
}

/* Mounts the harness and waits for the fake engine to report ready. */
async function compose(shown: Parameters<SetParts>[0], mounted: object[]) {
	const target = document.createElement('div')
	document.body.append(target)

	const exposed: Exposed = {}

	const component = mount(ComposedPlayer, {
		target,
		props: {
			backend: fakeBackend(),
			expose: (setParts: SetParts) => {
				exposed.set = setParts
			},
		},
	})

	mounted.push(component)

	const { set } = exposed

	if (!set) {
		throw new Error('the harness did not expose its parts')
	}

	set(shown)
	flushSync()
	// The engine loads lazily: let its import and `load` settle.
	await sleep(0)
	await tick()

	const video = target.querySelector('video')

	if (!video) {
		throw new Error('no video')
	}

	const play = mock(async () => {
		// Happy-dom has no media to play; the spec counts the calls.
	})

	video.play = play

	return { set, target, video, play }
}

function update(video: HTMLVideoElement, time: number) {
	video.currentTime = time
	video.dispatchEvent(new Event('timeupdate'))
}

function pressSpace() {
	document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
}

describe('Player', () => {
	const mounted: object[] = []

	afterEach(async () => {
		await Promise.all(mounted.splice(0).map(async (component) => unmount(component)))
		document.body.innerHTML = ''
		vi.useRealTimers()
	})

	it('plays and takes keys without Player.Controls', async () => {
		const { target, play } = await compose({}, mounted)

		expect(target.querySelector('[aria-label="Play"]')).toBeNull()
		pressSpace()
		expect(play).toHaveBeenCalledTimes(1)
	})

	it('stops taking keys once Player.Keyboard goes', async () => {
		const { set, play } = await compose({}, mounted)

		set({ keyboard: false })
		flushSync()
		pressSpace()
		expect(play).not.toHaveBeenCalled()
	})

	it('respects a paused seek to the start of an auto range but skips on normal playback', async () => {
		const { video } = await compose({ autoSkip: true }, mounted)

		video.dispatchEvent(new Event('seeking'))
		update(video, 10)
		Object.defineProperty(video, 'paused', { value: false })
		update(video, 10.25)
		expect(video.currentTime).toBe(10.25)

		video.dispatchEvent(new Event('seeking'))
		update(video, 9.8)
		update(video, 10.1)
		expect(video.currentTime).toBe(20)
	})

	it('skips overlapping auto ranges in one jump until the longer one unmounts', async () => {
		const { set, video } = await compose({ autoSkip: true, longAutoSkip: true }, mounted)
		Object.defineProperty(video, 'paused', { value: false })

		video.dispatchEvent(new Event('seeking'))
		update(video, 9.8)
		update(video, 10.1)
		video.dispatchEvent(new Event('seeking'))
		update(video, video.currentTime)
		update(video, video.currentTime + 0.25)
		expect(video.currentTime).toBe(30.25)

		video.dispatchEvent(new Event('seeking'))
		update(video, 12)
		update(video, 12.25)
		expect(video.currentTime).toBe(12.25)

		set({ longAutoSkip: false })
		flushSync()
		video.dispatchEvent(new Event('seeking'))
		update(video, 9.8)
		update(video, 10.1)
		expect(video.currentTime).toBe(20)
	})

	it('skips touching auto ranges in one jump', async () => {
		const { video } = await compose({ autoSkip: true, touchingAutoSkip: true }, mounted)
		Object.defineProperty(video, 'paused', { value: false })

		video.dispatchEvent(new Event('seeking'))
		update(video, 9.8)
		update(video, 10.1)
		video.dispatchEvent(new Event('seeking'))
		update(video, video.currentTime)
		update(video, video.currentTime + 0.25)
		expect(video.currentTime).toBe(30.25)

		// A seek into the first range leaves the second one to be skipped.
		video.dispatchEvent(new Event('seeking'))
		update(video, 12)
		update(video, 19.9)
		expect(video.currentTime).toBe(19.9)
		update(video, 20.1)
		expect(video.currentTime).toBe(30)
	})

	it('wakes hidden controls on a touch unless Player.TapSeek takes it', async () => {
		const { set, target, video } = await compose({ controls: true }, mounted)
		const surface = target.querySelector<HTMLElement>('[aria-label="Play or pause"]')

		if (!surface) {
			throw new Error('no surface')
		}

		vi.useFakeTimers()
		Object.defineProperty(video, 'paused', { value: false })
		update(video, 1)

		function touchHidden() {
			surface?.dispatchEvent(
				new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true }),
			)
			vi.advanceTimersByTime(3000)
			flushSync()
			expect(surface?.dataset.controlsHidden).toBe('true')
			surface?.dispatchEvent(
				new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }),
			)
			flushSync()

			return surface?.dataset.controlsHidden
		}

		expect(touchHidden()).toBe('false')
		set({ tapSeek: true })
		flushSync()
		expect(touchHidden()).toBe('true')
	})

	it('draws segments as they are added and removed', async () => {
		const { set, target, video } = await compose({ controls: true }, mounted)

		// The bar learns the duration from the engine on the next media event.
		video.dispatchEvent(new Event('durationchange'))
		flushSync()

		function runs() {
			return target.querySelectorAll('[style*="--color"]').length
		}

		expect(runs()).toBe(0)
		set({ segments: [{ start: 10, end: 20, color: 'red', label: 'Sponsor' }] })
		flushSync()
		expect(runs()).toBe(1)
		set({ segments: [] })
		flushSync()
		expect(runs()).toBe(0)
	})
})
