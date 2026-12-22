/* Listens to the page and the video, filling the lists in spike.ts. */
import { swapFunctions } from 'astro:transitions/client'

import { read } from './measure'
import { frames, note, report, samples, spike, swaps, visibility } from './spike'

const SAMPLE_MS = 25

const PROGRESS_MS = 2000

/** `?host=still`: replaces only `<main>`, so the host outside it is never moved. */
export function keepHostStill(): void {
	document.addEventListener('astro:before-swap', (event) => {
		event.swap = () => {
			const next = event.newDocument
			swapFunctions.deselectScripts(next)
			swapFunctions.swapRootAttributes(next)
			swapFunctions.swapHeadElements(next)
			const main = next.querySelector('main')

			if (main) {
				document.querySelector('main')?.replaceWith(main)
			}
		}
	})
}

export function reportProgress(): void {
	for (const type of [
		'visibilitychange',
		'astro:before-swap',
		'astro:after-swap',
		'astro:page-load',
	]) {
		document.addEventListener(type, () => {
			report(`${type} (${document.visibilityState})`)
		})
	}

	globalThis.addEventListener('pagehide', () => {
		report('pagehide')
	})

	globalThis.addEventListener('error', (event) => {
		report(`error ${event instanceof ErrorEvent ? event.message : ''}`)
	})

	globalThis.addEventListener('unhandledrejection', (event) => {
		report(`rejection ${event instanceof PromiseRejectionEvent ? `${event.reason}` : ''}`)
	})
}

export function noteVideoEvents(video: HTMLVideoElement): void {
	for (const type of [
		'play',
		'playing',
		'pause',
		'waiting',
		'stalled',
		'emptied',
		'loadstart',
		'abort',
		'error',
		'seeking',
		'ended',
	]) {
		video.addEventListener(type, () => {
			note(type)
		})
	}
}

function recordSwaps(video: HTMLVideoElement): void {
	let end = read(video)
	let { detaches, atomicMoves } = spike

	document.addEventListener('astro:before-swap', () => {
		end = read(video)
		;({ detaches, atomicMoves } = spike)
	})

	document.addEventListener('astro:after-swap', () => {
		note(`swapped to ${location.pathname}`)
		swaps.push({
			to: location.pathname,
			detaches: spike.detaches - detaches,
			atomicMoves: spike.atomicMoves - atomicMoves,
			end,
			start: read(video),
			grewTo: 0,
			stayedMs: 0,
		})

		const host = document.querySelector<HTMLElement>('[data-host]')

		if (host) {
			// Docks by changing the host's box, as the mini-player will.
			host.dataset.mode = location.pathname === '/watch' ? 'page' : 'dock'
		}
	})
}

/* In the event itself: a locked phone may suspend the page before a poll would see it hidden. */
export function recordVisibility(video: HTMLVideoElement): void {
	document.addEventListener('visibilitychange', () => {
		const visible = document.visibilityState === 'visible'
		note(visible ? 'page visible' : 'page hidden')
		visibility.push({ visible, clock: Date.now(), video: read(video) })
	})
}

export function recordPlayback(video: HTMLVideoElement): void {
	function onFrame(at: number) {
		frames.push(at)
		video.requestVideoFrameCallback(onFrame)
	}

	video.requestVideoFrameCallback(onFrame)

	setInterval(() => {
		samples.push(read(video))
	}, SAMPLE_MS)

	setInterval(() => {
		report('tick')
	}, PROGRESS_MS)

	recordSwaps(video)
}
