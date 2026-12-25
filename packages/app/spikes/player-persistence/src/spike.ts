/* The state public/probe.js set up before the player loaded. It survives ClientRouter navigations. */
import type { Sample, Swap } from './measure'

interface Spike {
	options: URLSearchParams
	nativeMoveBefore: boolean
	detaches: number
	atomicMoves: number
	sources: { type: string; source: MediaSource }[]
	events: [number, string][]
}

declare global {
	var spike: Spike
}

export const { spike } = globalThis

export const samples: Sample[] = []

export const frames: number[] = []

export const swaps: Swap[] = []

/** The page going to the background and back once the lock test began, by the wall clock. */
export const visibility: { visible: boolean; clock: number; video: Sample }[] = []

export function note(name: string): void {
	spike.events.push([Math.round(performance.now()), name])
}

/** Tells the server where the run is, so a page that is suspended or closed midway still leaves a trace. */
export function report(name: string): void {
	const video = document.querySelector('video')

	const state = video
		? `${video.currentTime.toFixed(2)} ${video.paused ? 'paused' : 'playing'} ready ${video.readyState}`
		: 'no video'

	navigator.sendBeacon('/progress', `${spike.options.get('label') ?? ''} ${name} at ${state}`)
}

export function show(text: string): void {
	const output = document.querySelector('[data-output]')

	if (output) {
		output.textContent = text
	}
}

export async function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms)
	})
}

export async function until(met: () => boolean): Promise<void> {
	while (!met()) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- polling
		await wait(50)
	}
}
