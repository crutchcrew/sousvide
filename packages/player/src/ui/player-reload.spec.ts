import { sleep } from 'bun'
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'

import { playbackFactory } from '../../tests/factories/playback'
import { fakeBackend } from '../engine/engine-backend-test-harness'
import { setupEngineTests, shaka } from '../engine/engine-test-harness'

const { PlayerState } = await import('./player.state')

/* The state with the real engine under it, which knows where a reload will resume. */
describe('PlayerState during a protocol reload', () => {
	const loads = Promise.withResolvers<null>()

	beforeAll(() => {
		Object.assign(globalThis, {
			matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
		})
	})

	afterAll(() => {
		Reflect.deleteProperty(globalThis, 'matchMedia')
	})
	setupEngineTests()

	it.each(['the page is hidden', 'another video loads', 'the player goes away'])(
		'offers the position the reload resumes at when %s',
		async (leaving) => {
			const load = spyOn(shaka.Player.prototype, 'load').mockImplementation(async () => {
				// The first stream plays at once.
			})

			const backend = fakeBackend()
			backend.playback.mockResolvedValue(playbackFactory.build({ sources: ['dash', 'hls'] }))

			const player = new PlayerState({
				backend,
				seekStep: 10,
				quality: 'auto',
				cellularQuality: 'auto',
				minimumQuality: '144p',
			})

			const video = document.createElement('video')
			const element = { readyState: 4, currentTime: 42, paused: false }

			for (const key of ['readyState', 'currentTime', 'paused'] as const) {
				Object.defineProperty(video, key, { configurable: true, get: () => element[key] })
			}

			const offered: number[] = []
			player.on('position', ({ seconds }) => {
				offered.push(seconds)
			})
			player.load({ videoId: 'abcdefghijk', type: 'video', title: '', poster: '' })
			const unmount = player.mount(video, document.createElement('div'))
			await sleep(0)
			video.dispatchEvent(new Event('playing'))
			expect(player.position()).toBe(42)

			load.mockImplementation(async () => {
				// As in a browser: the emptied element is paused at 0 until the new stream is there.
				Object.assign(element, { readyState: 0, currentTime: 0, paused: true })
				video.dispatchEvent(new Event('timeupdate'))
				await loads.promise
			})
			player.setProtocol('hls')
			await sleep(0)
			expect(video.currentTime).toBe(0)

			if (leaving === 'the page is hidden') {
				globalThis.dispatchEvent(new Event('pagehide'))
			} else if (leaving === 'another video loads') {
				player.load({ videoId: 'lmnopqrstuv', type: 'video', title: '', poster: '' })
			} else {
				unmount()
				// The app saves on its own way out, which can come after the player's.
				offered.push(player.position() ?? Number.NaN)
			}

			expect(offered).toEqual([42])
			unmount()
			load.mockRestore()
		},
	)
})
