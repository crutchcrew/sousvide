import { describe, expect, it } from 'bun:test'

import { swallowsOutsideClick } from './outside-press'

const elsewhere = { onBackdrop: false, onOpener: false }

describe('swallowsOutsideClick', () => {
	it('lets the click reach what was pressed', () => {
		expect(swallowsOutsideClick(elsewhere, false)).toBe(false)
	})

	it("swallows the click on a sheet's scrim", () => {
		expect(swallowsOutsideClick({ ...elsewhere, onBackdrop: true }, false)).toBe(true)
	})

	describe('with swallowOutsideClick', () => {
		it('swallows the click', () => {
			expect(swallowsOutsideClick(elsewhere, true)).toBe(true)
		})

		it("lets another menu's opener open its menu in the same click", () => {
			expect(swallowsOutsideClick({ ...elsewhere, onOpener: true }, true)).toBe(false)
		})
	})
})
