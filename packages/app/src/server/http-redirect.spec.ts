import { describe, expect, it } from 'bun:test'

import { adapterPort, httpsLocation } from './http-redirect'

describe('http-redirect', () => {
	describe('adapterPort', () => {
		it('is SOUSVIDE_PORT when set, whatever PORT says', () => {
			expect(adapterPort({ sousvidePort: 8443 })).toBe(8443)
			expect(adapterPort({ sousvidePort: 8443, port: '9000' })).toBe(8443)
		})

		it('is a PORT set for the adapter when SOUSVIDE_PORT is unset', () => {
			expect(adapterPort({ port: '8443' })).toBe(8443)
		})

		it('is 7676 when neither is set, or PORT is empty', () => {
			expect(adapterPort({})).toBe(7676)
			expect(adapterPort({ port: '' })).toBe(7676)
		})
	})

	describe('httpsLocation', () => {
		it('keeps the path and query on the public origin', () => {
			expect(
				httpsLocation(
					new Request('http://svid.example.com/watch?v=abc'),
					new URL('https://svid.example.com'),
				),
			).toBe('https://svid.example.com/watch?v=abc')
		})
	})
})
