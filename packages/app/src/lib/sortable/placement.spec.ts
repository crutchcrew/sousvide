import { describe, expect, it } from 'bun:test'

import { place } from './placement'

/** Rows of these heights, 10 px apart, the first one at 100. */
function rowsOf(...heights: number[]) {
	let top = 100

	return heights.map((height) => {
		const row = { top, height }

		top += height + 10

		return row
	})
}

describe('place', () => {
	const even = rowsOf(50, 50, 50, 50)

	it('leaves everything where it is until a row is half passed', () => {
		expect(place(even, 1, 160)).toEqual({ top: 160, index: 1, shifts: [0, 0, 0, 0] })
		expect(place(even, 1, 184)).toEqual({ top: 184, index: 1, shifts: [0, 0, 0, 0] })
		expect(place(even, 1, 186)).toEqual({ top: 186, index: 2, shifts: [0, 0, -60, 0] })
	})

	it('moves the rows between the old place and the new one by the room of the lifted row', () => {
		expect(place(even, 0, 280).shifts).toEqual([0, -60, -60, -60])
		expect(place(even, 3, 100).shifts).toEqual([60, 60, 60, 0])
		expect(place(rowsOf(50, 80, 50), 1, 100)).toEqual({ top: 100, index: 0, shifts: [90, 0, 0] })
	})

	it('finds the same place on the way down and on the way up', () => {
		const uneven = rowsOf(40, 120, 60, 80)
		const places = Array.from({ length: 300 }, (_, step) => place(uneven, 0, 80 + step).index)

		expect(places).toEqual(places.toSorted((a, b) => a - b))
		expect(new Set(places)).toEqual(new Set([0, 1, 2, 3]))
	})

	it('keeps the lifted row between the ends of the list, where it can still reach both places', () => {
		expect(place(even, 1, -500)).toMatchObject({ top: 100, index: 0 })
		expect(place(even, 1, 5000)).toMatchObject({ top: 280, index: 3 })
	})

	it('has nowhere to move the only row to', () => {
		expect(place(rowsOf(50), 0, 400)).toEqual({ top: 100, index: 0, shifts: [0] })
	})
})
