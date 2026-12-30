import { describe, expect, it } from 'bun:test'

import { heatmapPath } from './heatmap-path'

describe('heatmapPath', () => {
	const heatmap = {
		start: 0,
		end: 40,
		markers: [
			{ start: 0, intensity: 0 },
			{ start: 20, intensity: 1 },
		],
	}

	it('draws a closed area through the middle of each marker, from the least height to the full one', () => {
		expect(heatmapPath(heatmap, 40)).toBe('M0,40L0,36L25,36C50,36 50,0 75,0L100,0L100,40Z')
	})

	it('covers only its part of a longer video', () => {
		expect(heatmapPath(heatmap, 80)).toBe('M0,40L0,36L12.5,36C25,36 25,0 37.5,0L50,0L50,40Z')
	})

	it('starts where the markers do', () => {
		expect(heatmapPath({ ...heatmap, start: 10, markers: [{ start: 10, intensity: 1 }] }, 40)).toBe(
			'M25,40L25,0L62.5,0L100,0L100,40Z',
		)
	})

	it('draws nothing without markers or before the duration is known', () => {
		expect(heatmapPath({ ...heatmap, markers: [] }, 40)).toBe('')
		expect(heatmapPath(heatmap, 0)).toBe('')
	})
})
