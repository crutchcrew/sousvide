import { describe, expect, it } from 'bun:test'

import type { Storyboard } from '#/server/invidious/storyboards'

import { pickStoryboardLevel, storyboardSheetUrl } from './storyboard'

function level(width: number, extra: Partial<Storyboard> = {}): Storyboard {
	return {
		url: `https://i.ytimg.com/sb/DLOQOUWmRpI/storyboard3_L0/M$M.jpg?sigh=${width}`,
		width,
		height: Math.round((width * 9) / 16),
		count: 100,
		interval: 10_000,
		rows: 5,
		columns: 5,
		imagesCount: 4,
		...extra,
	}
}

describe('storyboard', () => {
	describe('pickStoryboardLevel', () => {
		it('picks the largest level no wider than 320 px', () => {
			expect(pickStoryboardLevel([level(48), level(160), level(320), level(640)])?.width).toBe(320)
			expect(pickStoryboardLevel([level(48), level(160), level(640)])?.width).toBe(160)
		})

		it('picks the widest level whatever the order of the spec', () => {
			expect(pickStoryboardLevel([level(320), level(48), level(160)])?.width).toBe(320)
		})

		it('picks nothing when every level is wider or there are none', () => {
			expect(pickStoryboardLevel([level(640), level(1280)])).toBeNull()
			expect(pickStoryboardLevel([])).toBeNull()
		})
	})

	describe('storyboardSheetUrl', () => {
		it('puts the sheet index into the level template', () => {
			expect(storyboardSheetUrl(level(320), 2)?.href).toBe(
				'https://i.ytimg.com/sb/DLOQOUWmRpI/storyboard3_L0/M2.jpg?sigh=320',
			)
		})

		it('rejects an index outside the level', () => {
			expect(storyboardSheetUrl(level(320), 4)).toBeNull()
			expect(storyboardSheetUrl(level(320), -1)).toBeNull()
			expect(storyboardSheetUrl(level(320), 0.5)).toBeNull()
		})

		it('rejects a spec that points away from YouTube image hosts', () => {
			expect(
				storyboardSheetUrl(level(320, { url: 'https://evil.example/sb/M$M.jpg' }), 0),
			).toBeNull()
			expect(storyboardSheetUrl(level(320, { url: 'http://i.ytimg.com/sb/M$M.jpg' }), 0)).toBeNull()
		})
	})
})
