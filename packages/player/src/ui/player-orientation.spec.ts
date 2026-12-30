import { sleep } from 'bun'
import { afterEach, describe, expect, it, mock } from 'bun:test'

import '../../tests/harness/player-dom'
import { fakeBackend } from '../engine/engine-backend-test-harness'
import type { PlayerSpec } from './player.state'

const { PlayerState } = await import('./player.state')

const A: PlayerSpec = { videoId: 'videoAAAAAA', type: 'video', title: 'A', poster: '' }

function createPlayer() {
	return new PlayerState({
		backend: fakeBackend(),
		seekStep: 10,
		quality: 'auto',
		cellularQuality: 'auto',
		minimumQuality: '144p',
	})
}

type Player = ReturnType<typeof createPlayer>

function stubOrientation() {
	const lock = mock(async (_orientation: string) => {
		// Happy-dom has no screen to turn.
	})

	const unlock = mock(() => {
		// Happy-dom has no screen to turn.
	})

	Object.defineProperty(screen, 'orientation', { configurable: true, value: { lock, unlock } })

	return { lock, unlock }
}

function setFullscreenElement(value: Element | null) {
	Object.defineProperty(document, 'fullscreenElement', { configurable: true, value })
	document.dispatchEvent(new Event('fullscreenchange'))
}

describe('PlayerState orientation lock', () => {
	afterEach(() => {
		Reflect.deleteProperty(document, 'fullscreenElement')
		Reflect.deleteProperty(document, 'fullscreenEnabled')
		Reflect.deleteProperty(screen, 'orientation')
	})

	it('turns the screen to the shape of each video that loads in fullscreen', async () => {
		const player = createPlayer()
		const { lock } = stubOrientation()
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

		setFullscreenElement(root)
		await load('videoBBBBBB', 1080, 1920)
		await load('videoAAAAAA', 1920, 1080)

		expect(lock.mock.calls).toEqual([['portrait'], ['landscape']])
		unmount()
	})

	it('unlocks the screen when the player unmounts in fullscreen', () => {
		const player = createPlayer()
		const { unlock } = stubOrientation()
		const root = document.createElement('div')
		const unmount = player.mount(document.createElement('video'), root)

		setFullscreenElement(root)
		// Removing the root ends its fullscreen at once; the event comes after the unmount.
		Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
		unmount()

		expect(unlock).toHaveBeenCalledTimes(1)
	})

	it('finishes unmounting when a hidden page refuses the unlock', () => {
		const player = createPlayer()
		const { unlock } = stubOrientation()
		const root = document.createElement('div')
		const unmount = player.mount(document.createElement('video'), root)

		unlock.mockImplementation(() => {
			throw new DOMException('The page is hidden', 'SecurityError')
		})
		setFullscreenElement(root)
		unmount()

		expect(unlock).toHaveBeenCalledTimes(1)
		expect(player.fullscreen).toBe(false)
	})

	it('finishes unmounting in every kind of fullscreen without the Screen Orientation API', () => {
		// Happy-dom has no screen.orientation, like older browsers.
		expect('orientation' in screen).toBe(false)

		const enter = {
			page(_player: Player, _video: HTMLVideoElement, root: HTMLElement) {
				setFullscreenElement(root)
			},
			native(_player: Player, video: HTMLVideoElement) {
				video.dispatchEvent(new Event('webkitbeginfullscreen'))
			},
			inPage(player: Player) {
				player.enterInPageFullscreen()
			},
		}

		for (const enterFullscreen of Object.values(enter)) {
			const player = createPlayer()
			const video = document.createElement('video')
			const root = document.createElement('div')
			const unmount = player.mount(video, root)

			enterFullscreen(player, video, root)
			expect(player.fullscreen).toBe(true)

			unmount()
			expect(player.fullscreen).toBe(false)
			Reflect.deleteProperty(document, 'fullscreenElement')
		}
	})

	it('leaves the screen alone when fullscreen ends before its request settles', async () => {
		const player = createPlayer()
		const { lock } = stubOrientation()
		const root = document.createElement('div')

		Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true })
		root.requestFullscreen = async () => {
			setFullscreenElement(root)
		}

		const unmount = player.mount(document.createElement('video'), root)

		const request = player.toggleFullscreen()
		setFullscreenElement(null)
		await request
		expect(lock).not.toHaveBeenCalled()

		await player.toggleFullscreen()
		expect(lock).toHaveBeenCalledTimes(1)
		unmount()
	})
})
