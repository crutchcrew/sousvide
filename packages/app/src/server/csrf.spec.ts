import { describe, expect, it } from 'bun:test'

import { checkCsrf, siteOrigin } from './csrf'
import { engineTrust } from './engine'

const SITE = 'https://app.example.com'

const OTHER = 'https://evil.example.com'

function req(
	method: string,
	headers: Record<string, string> = {},
	url = `${SITE}/api/test`,
): Request {
	return new Request(url, { method, headers })
}

describe('CSRF', () => {
	describe('siteOrigin', () => {
		it('uses the Host header with the request URL protocol when SOUSVIDE_PUBLIC_ORIGIN is unset', () => {
			const request = new Request('http://localhost:7676/signup', {
				headers: { host: '127.0.0.1:7676' },
			})

			expect(siteOrigin(request, null)).toBe('http://127.0.0.1:7676')
		})

		it('takes the scheme the engine forwards, and only from the engine', () => {
			const secret = 'f'.repeat(64)

			const behindTls = new Request('http://localhost:7677/signup', {
				headers: {
					host: 'svid.example.com',
					'x-forwarded-proto': 'https',
					'x-sousvide-engine': secret,
				},
			})

			expect(siteOrigin(behindTls, null, engineTrust(secret))).toBe('https://svid.example.com')

			const forged = new Request('http://localhost:7677/signup', {
				headers: { host: 'svid.example.com', 'x-forwarded-proto': 'https' },
			})

			expect(siteOrigin(forged, null, engineTrust(secret))).toBe('http://svid.example.com')
			// Without the engine the header means nothing, as before
			expect(siteOrigin(forged, null)).toBe('http://svid.example.com')
		})

		it('falls back to the request URL host when the Host header is absent', () => {
			const request = new Request('http://localhost:7676/signup')
			expect(siteOrigin(request, null)).toBe('http://localhost:7676')
		})

		it('normalizes SOUSVIDE_PUBLIC_ORIGIN with a trailing slash', () => {
			expect(siteOrigin(new Request('http://localhost:7676/signup'), 'https://svid.example/')).toBe(
				'https://svid.example',
			)
		})

		it('normalizes SOUSVIDE_PUBLIC_ORIGIN with a path', () => {
			expect(
				siteOrigin(new Request('http://localhost:7676/signup'), 'https://svid.example/base/path'),
			).toBe('https://svid.example')
		})

		it('accepts the public Origin for an internal proxy URL', () => {
			const request = req(
				'POST',
				{ Origin: 'https://svid.example' },
				'http://localhost:7676/signup',
			)

			expect(checkCsrf(request, siteOrigin(request, 'https://svid.example'))).toBeNull()
		})

		it('rejects an origin other than SOUSVIDE_PUBLIC_ORIGIN for an internal proxy URL', () => {
			const request = req('POST', { Origin: OTHER }, 'http://localhost:7676/signup')
			expect(checkCsrf(request, siteOrigin(request, 'https://svid.example'))?.status).toBe(403)
		})
	})

	describe('checkCsrf', () => {
		// -------------------------------------------------------------------------
		// Safe methods — never checked
		// -------------------------------------------------------------------------

		it('GET is always allowed (no headers)', () => {
			expect(checkCsrf(req('GET'), SITE)).toBeNull()
		})

		it('HEAD is always allowed', () => {
			expect(checkCsrf(req('HEAD'), SITE)).toBeNull()
		})

		it('OPTIONS is always allowed', () => {
			expect(checkCsrf(req('OPTIONS'), SITE)).toBeNull()
		})

		it('GET with a cross-origin Origin is still allowed', () => {
			expect(checkCsrf(req('GET', { Origin: OTHER }), SITE)).toBeNull()
		})

		// -------------------------------------------------------------------------
		// Same-origin POST passes
		// -------------------------------------------------------------------------

		it('POST with matching Origin passes', () => {
			expect(checkCsrf(req('POST', { Origin: SITE }), SITE)).toBeNull()
		})

		it('POST with Sec-Fetch-Site: same-origin (no Origin) passes', () => {
			expect(checkCsrf(req('POST', { 'Sec-Fetch-Site': 'same-origin' }), SITE)).toBeNull()
		})

		it('POST with Sec-Fetch-Site: none (user-initiated, no Origin) passes', () => {
			expect(checkCsrf(req('POST', { 'Sec-Fetch-Site': 'none' }), SITE)).toBeNull()
		})

		// -------------------------------------------------------------------------
		// Cross-origin requests are rejected
		// -------------------------------------------------------------------------

		it('POST with cross-origin Origin returns 403', async () => {
			const res = checkCsrf(req('POST', { Origin: OTHER }), SITE)
			expect(res).not.toBeNull()

			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(res!.status).toBe(403)
			// oxlint-disable-next-line typescript/no-non-null-assertion, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const body = (await res!.json()) as { error: { code: string } }
			expect(body.error.code).toBe('CSRF')
		})

		it('DELETE with cross-origin Origin returns 403', async () => {
			const res = checkCsrf(req('DELETE', { Origin: OTHER }), SITE)
			expect(res).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(res!.status).toBe(403)
		})

		it('POST with Sec-Fetch-Site: cross-site (no Origin) returns 403', async () => {
			const res = checkCsrf(req('POST', { 'Sec-Fetch-Site': 'cross-site' }), SITE)
			expect(res).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(res!.status).toBe(403)
			// oxlint-disable-next-line typescript/no-non-null-assertion, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const body = (await res!.json()) as { error: { code: string } }
			expect(body.error.code).toBe('CSRF')
		})

		it('POST with Sec-Fetch-Site: same-site (no Origin) returns 403', async () => {
			const res = checkCsrf(req('POST', { 'Sec-Fetch-Site': 'same-site' }), SITE)
			expect(res).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(res!.status).toBe(403)
		})

		// -------------------------------------------------------------------------
		// No origin information at all — reject
		// -------------------------------------------------------------------------

		it('POST with no Origin and no Sec-Fetch-Site returns 403', async () => {
			const res = checkCsrf(req('POST'), SITE)
			expect(res).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(res!.status).toBe(403)
			// oxlint-disable-next-line typescript/no-non-null-assertion, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const body = (await res!.json()) as { error: { code: string } }
			expect(body.error.code).toBe('CSRF')
		})

		// -------------------------------------------------------------------------
		// JSON Content-Type from another origin is rejected
		// -------------------------------------------------------------------------

		it('POST with JSON content-type and cross-origin Origin returns 403', async () => {
			const res = checkCsrf(
				req('POST', { 'Content-Type': 'application/json', Origin: OTHER }),
				SITE,
			)

			expect(res).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(res!.status).toBe(403)
		})
	})
})
