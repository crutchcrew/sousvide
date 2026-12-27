import { describe, expect, it } from 'bun:test'

import { acceptEncoding } from './accept-encoding'

describe('acceptEncoding', () => {
	it.each([
		[null, undefined],
		['', undefined],
		['identity', undefined],
		['br, gzip', 'br'],
		['gzip;q=0.9,br;q=0.5', 'gzip'],
		['br;q=0,gzip', 'gzip'],
		['br; q = 0, gzip', 'gzip'],
		['br;q=0.5,*;q=0.8', 'gzip'],
		['*', 'br'],
		['*;q=0', undefined],
		['gzip;q=0,*', 'br'],
		['br;q=0,gzip;q=0,*', undefined],
		['x-gzip', 'gzip'],
		['BR; q=0.8, gzip;q=0.8', 'br'],
		['gzip;q=2', undefined],
		['br;q=invalid', undefined],
	] as const)('negotiates %j as %j', (header, expected) => {
		expect(acceptEncoding(header)).toBe(expected)
	})
	it('considers only available variants', () => {
		expect(acceptEncoding('br,gzip;q=0.5', ['gzip'])).toBe('gzip')
	})
})
