import { describe, expect, it } from 'bun:test'

import { engineTrust } from './engine'
import { clientUrl, publicUrl } from './public-url'

const SECRET = 'f'.repeat(64)

const behind = engineTrust(SECRET)

function request(headers: Record<string, string>): Request {
	return new Request('http://localhost:7676/watch?v=x', { headers })
}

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

	describe('clientUrl', () => {
		it('keeps the request URL without the engine', () => {
			expect(
				clientUrl(
					request({ 'x-forwarded-host': 'evil.test', 'x-forwarded-proto': 'https' }),
					engineTrust(),
				).href,
			).toBe('http://localhost:7676/watch?v=x')
		})

		it('takes the host and scheme the engine forwards', () => {
			const url = clientUrl(
				request({
					'x-sousvide-engine': SECRET,
					'x-forwarded-host': 'svid.example.com',
					'x-forwarded-proto': 'https',
				}),
				behind,
			)

			expect(url.href).toBe('https://svid.example.com/watch?v=x')
			expect(publicUrl('/social-preview.png', url, null)).toBe(
				'https://svid.example.com/social-preview.png',
			)
			expect(
				clientUrl(
					request({
						'x-sousvide-engine': SECRET,
						'x-forwarded-host': '192.168.1.5:7676',
						'x-forwarded-proto': 'http',
					}),
					behind,
				).href,
			).toBe('http://192.168.1.5:7676/watch?v=x')
		})

		it('ignores forwarding headers without the secret', () => {
			expect(
				clientUrl(
					request({
						'x-sousvide-engine': 'guess',
						'x-forwarded-host': 'evil.test',
						'x-forwarded-proto': 'https',
					}),
					behind,
				).href,
			).toBe('http://localhost:7676/watch?v=x')
		})

		it('keeps the request URL when the forwarded host is not a bare host', () => {
			for (const host of ['user@evil.test', 'evil.test/path', 'evil.test?q', 'a b']) {
				expect(
					clientUrl(
						request({
							'x-sousvide-engine': SECRET,
							'x-forwarded-host': host,
							'x-forwarded-proto': 'https',
						}),
						behind,
					).href,
				).toBe('http://localhost:7676/watch?v=x')
			}
		})
	})
})
