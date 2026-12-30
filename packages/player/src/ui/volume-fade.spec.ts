import { describe, expect, it } from 'bun:test'

import { volumeFade } from './volume-fade'

describe('volume fade', () => {
	it('fades from a volume the viewer picks on the way, and keeps it', () => {
		const video = { volume: 1, muted: false, paused: false }
		const fade = volumeFade(video)
		fade(6000)
		video.volume = 0.5
		fade(4000)
		expect(video.volume).toBe(0.5)
		fade(2000)
		expect(video.volume).toBe(0.25)
		fade(Number.POSITIVE_INFINITY)
		expect(video.volume).toBe(0.5)
	})

	it('leaves a muted video alone', () => {
		const video = { volume: 1, muted: true, paused: false }
		const fade = volumeFade(video)
		fade(1000)
		expect(video.volume).toBe(1)
	})

	it('gives up where the volume goes back by itself, as on iOS', () => {
		const video = { volume: 1, muted: false, paused: false }
		const fade = volumeFade(video)
		fade(9000)
		video.volume = 1
		fade(8000)
		fade(1000)
		expect(video.volume).toBe(1)
	})
})
