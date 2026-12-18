import { describe, expect, it } from 'bun:test'

import { reactive } from './reactive'

describe('reactive', () => {
	it('reads back what was written', () => {
		const state = reactive({ count: 1, label: 'a' })

		state.count = 2

		expect(state).toMatchObject({ count: 2, label: 'a' })
	})

	it('keeps each key apart', () => {
		const state = reactive({ count: 1, label: 'a' })

		state.label = 'b'

		expect(state.count).toBe(1)
	})

	it('ignores a write of the same value', () => {
		const items = [1]
		const state = reactive({ items })

		state.items = items

		expect(state.items).toBe(items)
	})
})
