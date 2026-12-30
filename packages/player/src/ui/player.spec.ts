import { sleep } from 'bun'
import { afterEach, describe, expect, it, vi } from 'bun:test'

import { compose, press, update } from '../../tests/harness/compose'
import type { MutatedPlayer } from '../../tests/harness/mutated-spec'
import { engines } from '../../tests/harness/player-dom'
import type { PlayerSpec } from './player.state'

const { flushSync, mount, unmount } = await import('svelte')

function regionName() {
	return document.querySelector('[role="region"]')?.getAttribute('aria-label')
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
		press(' ')
		expect(play).toHaveBeenCalledTimes(1)
	})

	it('stops taking keys once Player.Keyboard goes', async () => {
		const { set, play } = await compose({}, mounted)

		set({ keyboard: false })
		flushSync()
		press(' ')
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

	it('loads a new spec on the same <video>, and nothing for another spec of the same video', async () => {
		const { set, target, video } = await compose({}, mounted)

		const spec: PlayerSpec = { videoId: 'aqz-KE-bpKQ', type: 'video', title: 'Next', poster: '' }
		const loaded = engines.length
		set({ spec })
		flushSync()
		await sleep(0)
		set({ spec: { ...spec } })
		flushSync()
		await sleep(0)

		expect(target.querySelector('video')).toBe(video)
		expect(target.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('Next')
		expect(engines.slice(loaded).map(({ load }) => load.mock.calls[0]?.[0])).toEqual([
			'aqz-KE-bpKQ',
		])
	})

	it('follows a $state spec changed in place, and names the video that load() plays', async () => {
		const { default: MutatedSpec } = await import('../../tests/harness/mutated-spec.svelte')
		const loaded = engines.length
		const exposed: MutatedPlayer[] = []

		mounted.push(
			mount(MutatedSpec, {
				target: document.body,
				props: { expose: (player: MutatedPlayer) => exposed.push(player) },
			}),
		)
		flushSync()
		await sleep(0)
		const [{ player, change }] = exposed

		change('videoBBBBBB', 'B')
		flushSync()
		await sleep(0)
		expect(regionName()).toBe('B')

		player.load({ videoId: 'videoCCCCCC', type: 'video', title: 'C', poster: '' })
		flushSync()
		await sleep(0)
		expect(regionName()).toBe('C')

		// The prop still names B, and a change to the rest of it doesn't bring B back.
		change('videoBBBBBB', 'B, renamed')
		flushSync()
		await sleep(0)
		expect(regionName()).toBe('C')
		expect(engines.slice(loaded).map(({ load }) => load.mock.calls[0]?.[0])).toEqual([
			'videoAAAAAA',
			'videoBBBBBB',
			'videoCCCCCC',
		])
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
