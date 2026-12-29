import { describe, expect, it } from 'bun:test'

import { fillPlaceholder, formatFileSize } from './file-upload.utils'

describe('file upload text', () => {
	it.each([
		[1, '1 byte'],
		[1023, '1,023 bytes'],
		[1024, '1 kB'],
		[1536, '1.5 kB'],
		[1024 * 1024, '1 MB'],
		[2.25 * 1024 * 1024, '2.3 MB'],
	])('formats %d bytes in English', (bytes, expected) => {
		expect(formatFileSize(bytes, 'en')).toBe(expected)
	})

	it('writes the number and the unit in the given language', () => {
		expect(formatFileSize(1536, 'de')).toMatch(/^1,5\skB$/u)
		expect(formatFileSize(1536, 'fr')).toMatch(/^1,5\sko$/u)
	})

	it('keeps a file name as it is', () => {
		expect(fillPlaceholder('Remove {name}', 'name', '$& {size}.png')).toBe('Remove $& {size}.png')
	})
})
