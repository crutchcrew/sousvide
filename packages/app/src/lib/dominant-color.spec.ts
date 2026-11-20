import { describe, expect, it } from 'bun:test'

import { dominantColor } from './dominant-color'

type Rgb = [number, number, number]

/* Builds RGBA pixel data from `[color, pixelCount]` runs, like a canvas sample. */
function pixels(...runs: [Rgb, number][]) {
	const data: number[] = []

	for (const [[red, green, blue], count] of runs) {
		for (let i = 0; i < count; i += 1) {
			data.push(red, green, blue, 255)
		}
	}

	return new Uint8ClampedArray(data)
}

describe('dominantColor', () => {
	it('picks a small orange title over a large white and grey background', () => {
		const data = pixels([[250, 250, 250], 300], [[200, 200, 205], 220], [[240, 110, 20], 40])

		expect(dominantColor(data)).toBe('240 110 20')
	})

	it('returns null for a greyscale image', () => {
		const data = pixels([[10, 10, 10], 100], [[128, 128, 128], 300], [[245, 245, 245], 176])

		expect(dominantColor(data)).toBeNull()
	})

	it('picks blue from a mostly blue image', () => {
		const data = pixels([[30, 70, 220], 400], [[250, 250, 250], 100], [[20, 20, 20], 76])

		expect(dominantColor(data)).toBe('30 70 220')
	})

	it('ignores a few stray coloured pixels', () => {
		const data = pixels([[128, 128, 128], 570], [[255, 0, 0], 2])

		expect(dominantColor(data)).toBeNull()
	})

	describe('with a dull colour next to a grey background of 1000 pixels in total', () => {
		it.each([
			{ name: 'a dull hue below its 8% share', colour: [100, 120, 160], count: 70, expected: null },
			{
				name: 'a dull hue above its 8% share',
				colour: [100, 120, 160],
				count: 90,
				expected: '100 120 160',
			},
			{
				name: 'a dull skin tone below its 12% share',
				colour: [190, 150, 130],
				count: 110,
				expected: null,
			},
			{
				name: 'a dull skin tone above its 12% share',
				colour: [190, 150, 130],
				count: 130,
				expected: '190 150 130',
			},
		] as const)('handles $name', ({ colour, count, expected }) => {
			const data = pixels([[...colour], count], [[128, 128, 128], 1000 - count])

			expect(dominantColor(data)).toBe(expected)
		})
	})

	describe('for thumbnails modelled on real feed cards', () => {
		it('gives a dark but coloured teal scene its teal', () => {
			const data = pixels([[22, 62, 58], 1500], [[12, 40, 40], 600], [[236, 236, 230], 204])

			expect(dominantColor(data)).toMatch(/^(?:1\d|2\d) (?:5\d|6\d) (?:5\d|6\d)$/u)
		})

		it('finds a small vivid blue glow on a black thumbnail', () => {
			const data = pixels(
				[[6, 6, 8], 1900],
				[[238, 238, 238], 180],
				[[70, 80, 225], 90],
				[[60, 60, 64], 134],
			)

			expect(dominantColor(data)).toBe('70 80 225')
		})

		it('gives warm oak and orange-brown tones a warm colour', () => {
			const data = pixels([[170, 120, 70], 1100], [[120, 70, 40], 700], [[40, 40, 44], 504])
			const [red = 0, green = 0, blue = 0] = (dominantColor(data) ?? '').split(' ').map(Number)

			expect([red > green, green > blue]).toEqual([true, true])
		})

		it('picks the blue sky over yellow lettering and green grass on a vivid thumbnail', () => {
			const data = pixels(
				[[50, 125, 240], 1200],
				[[250, 232, 30], 300],
				[[60, 170, 50], 400],
				[[255, 255, 255], 404],
			)

			const [red = 255, , blue = 0] = (dominantColor(data) ?? '').split(' ').map(Number)

			expect(blue > 200 && red < 90).toBe(true)
		})

		it('returns null for near-black and near-white content with no colour', () => {
			const data = pixels([[8, 8, 8], 1500], [[250, 250, 252], 800], [[4, 4, 6], 4])

			expect(dominantColor(data)).toBeNull()
		})

		it('keeps small skin patches on a dark muted frame from setting the tint', () => {
			const data = pixels([[38, 40, 44], 700], [[128, 128, 128], 200], [[200, 150, 130], 100])

			expect(dominantColor(data)).toBeNull()
		})
	})
})
