import { sleep } from 'bun'
import { mock, type Mock } from 'bun:test'

import './player-dom'
import { fakeBackend } from '../../src/engine/engine-backend-test-harness'
import type { TranscriptCue } from '../../src/transcript'
import type { SetParts } from './composed-parts'

const { flushSync, mount, tick } = await import('svelte')

const { default: ComposedPlayer } = await import('./composed-player.svelte')

/** Where the harness hands over its setter. */
interface Exposed {
	set?: SetParts
}

/** A mounted player, with `play` standing in for the video's own. */
interface Composed {
	set: SetParts
	target: HTMLElement
	video: HTMLVideoElement
	play: Mock<() => Promise<void>>
}

/** Mounts the harness and waits for the fake engine to report ready. */
export async function compose(
	shown: Parameters<SetParts>[0],
	mounted: object[],
	loadCues?: () => Promise<TranscriptCue[]>,
): Promise<Composed> {
	const target = document.createElement('div')
	document.body.append(target)

	const exposed: Exposed = {}

	const component = mount(ComposedPlayer, {
		target,
		props: {
			backend: fakeBackend(),
			loadCues,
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

/** Moves the playhead as playback would. */
export function update(video: HTMLVideoElement, time: number): void {
	video.currentTime = time
	video.dispatchEvent(new Event('timeupdate'))
}

/** Presses `key` with nothing focused. */
export function press(key: string, init: KeyboardEventInit = {}): void {
	document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
	flushSync()
}
