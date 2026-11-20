import { describe, expect, it } from 'bun:test'

import { secureConsentResponse } from './consent-headers'

describe('consent-headers', () => {
	it.each(['/authorize_token', '/authorize_token/'])(
		'consent replaces frame ancestors after Astro has generated the document CSP at %s',
		(pathname) => {
			const response = new Response('consent', {
				headers: {
					'Content-Security-Policy':
						"default-src 'self'; frame-ancestors 'self'; script-src 'sha256-test'",
				},
			})

			secureConsentResponse(response, pathname)

			expect([
				response.headers.get('Content-Security-Policy'),
				response.headers.get('Cache-Control'),
				response.headers.get('X-Frame-Options'),
			]).toEqual([
				"default-src 'self'; script-src 'sha256-test'; frame-ancestors 'none'",
				'no-store',
				'DENY',
			])
		},
	)
})
