import type { Attachment } from 'svelte/attachments'
import { MediaQuery } from 'svelte/reactivity'

/**
 * Samples the current frame of `video` into the two small canvases inside the container it is
 * attached to (an ambient glow drawn behind the player).
 *
 * The container holds a glow canvas and a bloom canvas, in that order. The sampled canvas is
 * deliberately tiny: the glow is a color field, not a picture, so the browser's own bilinear
 * upscaling plus the CSS blur finish the job. No pixel data is ever read back, so a cross-origin
 * source without CORS headers still works. The container gets `data-glow="sampled"` once a frame has
 * been drawn, which the markup uses to fade the static poster fallback out and the canvases in; if
 * `drawImage` throws for a tainted source the attribute is removed and the fallback stays.
 *
 * Sampling only runs while there is something worth sampling: playing, on screen, tab visible and
 * motion allowed. It is rAF-driven and throttled so it never fires on a frame the browser drops.
 * Under reduced motion the glow stays present but only re-samples when a frame lands after a seek.
 */

const SAMPLE_WIDTH = 24

const SAMPLE_HEIGHT = 14

const SAMPLE_RATE_FPS = 12

/** 1 is the video's own brightness; above it reads as emitted light rather than a color wash. */
const GAIN = 1

const HAVE_CURRENT_DATA = 2

let reducedMotion: MediaQuery | undefined

export function ambient(video: HTMLVideoElement | undefined): Attachment<HTMLElement> {
	return (container) => {
		if (!video) {
			// oxlint-disable-next-line unicorn/no-useless-undefined
			return undefined
		}

		const canvases = container.querySelectorAll('canvas')
		const minDelta = 1000 / SAMPLE_RATE_FPS
		reducedMotion ??= new MediaQuery('prefers-reduced-motion: reduce')
		const reduced = reducedMotion.current

		let blocked = false
		let onScreen = true
		let frameId = 0
		let lastSampleAt = 0

		// oxlint-disable-next-line eslint/func-style
		const sample = () => {
			// Hidden in the light scheme: skip the draw, but keep the loop so sampling resumes when it returns.
			if (blocked || video.readyState < HAVE_CURRENT_DATA || !container.checkVisibility()) {
				return
			}

			const extraGain = Math.max(0, GAIN - 1)

			for (const canvas of canvases) {
				const ctx = canvas.getContext('2d')

				if (!ctx) {
					continue
				}

				try {
					ctx.globalCompositeOperation = 'source-over'
					ctx.globalAlpha = 1
					ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)

					if (extraGain > 0) {
						// Composited onto itself with `lighter`, the frame gains light rather than paint.
						ctx.globalCompositeOperation = 'lighter'
						ctx.globalAlpha = extraGain
						ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
					}
				} catch {
					// A few strict configurations throw for a tainted cross-origin source: keep the fallback.
					blocked = true
					delete container.dataset.glow
					update()

					return
				}
			}

			container.dataset.glow = 'sampled'
		}

		// oxlint-disable-next-line eslint/func-style
		const tick = (now: number) => {
			frameId = requestAnimationFrame(tick)

			if (now - lastSampleAt < minDelta) {
				return
			}

			lastSampleAt = now
			sample()
		}

		// Read from the element rather than assumed, so a video already playing still drives the loop.
		function update() {
			cancelAnimationFrame(frameId)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			const playing = !(video!.paused || video!.ended)

			if (!blocked && !reduced && playing && onScreen && !document.hidden) {
				frameId = requestAnimationFrame(tick)
			}
		}

		const observer = new IntersectionObserver(([entry]) => {
			onScreen = entry.isIntersecting
			update()
		})

		observer.observe(container)

		const stateEvents = ['play', 'playing', 'pause', 'ended', 'loadeddata']
		const frameEvents = ['loadeddata', 'seeked']

		for (const name of stateEvents) {
			video.addEventListener(name, update)
		}

		for (const name of frameEvents) {
			video.addEventListener(name, sample)
		}

		document.addEventListener('visibilitychange', update)

		sample()
		update()

		return () => {
			cancelAnimationFrame(frameId)
			observer.disconnect()

			for (const name of stateEvents) {
				video.removeEventListener(name, update)
			}

			for (const name of frameEvents) {
				video.removeEventListener(name, sample)
			}

			document.removeEventListener('visibilitychange', update)
			delete container.dataset.glow
		}
	}
}
