import { afterEach, describe, expect, it } from 'bun:test'

import { compose } from '../../../tests/harness/compose'
import type { PlayerSpec } from '../player.state'

const { flushSync, unmount } = await import('svelte')

/* The fake engine's video lasts 100 s. */
const heatmap = {
	start: 0,
	end: 100,
	peak: { start: 40, end: 60 },
	markers: [
		{ start: 0, intensity: 0 },
		{ start: 50, intensity: 1 },
	],
}

const chapter = { start: 0, end: 100, label: 'Chapter' }

describe('Player.ProgressBarHeatmap', () => {
	const mounted: object[] = []

	afterEach(async () => {
		await Promise.all(mounted.splice(0).map(async (component) => unmount(component)))
		document.body.innerHTML = ''
	})

	/** The seek bar of a video with the graph, hovered at `time`. */
	async function hoveredAt(time: number, type: PlayerSpec['type'], sponsored = false) {
		const spec = { videoId: 'videoAAAAAA', type, title: '', poster: '', heatmap }
		const sponsor = { start: 45, end: 60, label: 'Sponsor', color: 'red' }
		const segments = sponsored ? [chapter, sponsor] : [chapter]
		const { target, video } = await compose({ spec, controls: true, segments }, mounted)
		const bar = target.querySelector('input[aria-label="Seek"]')?.parentElement

		if (!bar) {
			throw new Error('no seek bar')
		}

		bar.getBoundingClientRect = () => new DOMRect(0, 0, 100, 3)
		// The bar learns the duration from the engine on the next media event.
		video.dispatchEvent(new Event('durationchange'))
		bar.dispatchEvent(new PointerEvent('pointerenter', { clientX: time }))
		flushSync()

		return { graph: bar.querySelector('[data-player-heatmap]'), text: bar.textContent }
	}

	it('draws the graph, and names the peak in place of the chapter', async () => {
		const peak = await hoveredAt(50, 'video')

		expect(peak.graph).not.toBeNull()
		expect(peak.text).toContain('Most replayed')
		expect(peak.text).not.toContain('Chapter')

		const outside = await hoveredAt(70, 'video')

		expect(outside.text).toContain('Chapter')
	})

	it('leaves the label to a marked segment inside the peak', async () => {
		const { text } = await hoveredAt(50, 'video', true)

		expect(text).toContain('Sponsor')
		expect(text).not.toContain('Most replayed')
	})

	it('draws nothing on a live bar', async () => {
		const { graph, text } = await hoveredAt(50, 'livestream')

		expect(graph).toBeNull()
		expect(text).not.toContain('Most replayed')
	})
})
