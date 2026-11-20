import { describe, expect, it } from 'bun:test'

import { publicUrl } from './public-url'

describe('publicUrl', () => {
	it('uses the configured public origin behind a reverse proxy', () => {
		expect(
			publicUrl(
				'/social-preview.png',
				new URL('http://localhost:4321/watch?v=x'),
				'https://example.test',
			),
		).toBe('https://example.test/social-preview.png')
	})

	it('falls back to the request origin without a public origin', () => {
		expect(publicUrl('/social-preview.png', new URL('http://localhost:4321/watch?v=x'), null)).toBe(
			'http://localhost:4321/social-preview.png',
		)
	})
})
