import { sleep } from 'bun'
import { afterEach, describe, expect, it, mock } from 'bun:test'

import '../../tests/harness/player-dom'
import { fakeBackend } from '../engine/engine-backend-test-harness'
import type { PlayerSpec } from './player.state'

const { PlayerState } = await import('./player.state')

const A: PlayerSpec = { videoId: 'videoAAAAAA', type: 'video', title: 'A', poster: '' }

describe('PlayerState orientation lock', () => {
	afterEach(() => {
		Reflect.deleteProperty(document, 'fullscreenElement')
		Reflect.deleteProperty(screen, 'orientation')
	})

	it('turns the screen to the shape of each video that loads in fullscreen', async () => {
		const player = new PlayerState({
			backend: fakeBackend(),
			seekStep: 10,
			quality: 'auto',
			cellularQuality: 'auto',
			minimumQuality: '144p',
		})

		const lock = mock(async (_orientation: string) => {
			// Happy-dom has no screen to turn.
		})

		Object.defineProperty(screen, 'orientation', { configurable: true, value: { lock } })
		const video = document.createElement('video')
		const root = document.createElement('div')
		const unmount = player.mount(video, root)

		async function load(videoId: string, videoWidth: number, videoHeight: number) {
			player.load({ ...A, videoId })
			await sleep(0)

			for (const [key, value] of Object.entries({ videoWidth, videoHeight })) {
				Object.defineProperty(video, key, { configurable: true, value })
			}

			video.dispatchEvent(new Event('loadedmetadata'))
		}

		await load('videoAAAAAA', 1920, 1080)
		expect(lock).not.toHaveBeenCalled()

		Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: root })
		await load('videoBBBBBB', 1080, 1920)
		await load('videoAAAAAA', 1920, 1080)

		expect(lock.mock.calls).toEqual([['portrait'], ['landscape']])
		unmount()
	})
})
