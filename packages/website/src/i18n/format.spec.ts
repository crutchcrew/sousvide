import { describe, expect, it } from 'bun:test'

import { format } from './format'

describe('format', () => {
	it('replaces repeated named placeholders and preserves missing values', () => {
		expect(format('{name}: {name} {missing}', { name: 'Ada' })).toBe('Ada: Ada {missing}')
		expect(format('{name}')).toBe('{name}')
	})

	it('preserves literal replacement characters, empty values and ordinary text', () => {
		expect(format('{value} {empty}', { value: '$&', empty: '' })).toBe('$& ')
		expect(format('Plain text')).toBe('Plain text')
	})
})
