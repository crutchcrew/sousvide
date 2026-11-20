import { describe, expect, it } from 'bun:test'

import { checkCsrf } from '../../csrf'
import { csrfExempt } from './csrf-exempt'

describe('csrf-exempt', () => {
	it.each([
		[
			'/api/v1/auth/subscriptions/x',
			{ Authorization: 'Bearer invalid', Origin: 'https://evil.test' },
			true,
		],
		['/api/v1/auth/feed', { Cookie: 'SID=invalid' }, true],
		['/api/v1/auth/feed', { Authorization: 'bAsIc YTpi' }, true],
		// A Basic header the credential parser rejects leaves the cookie session in charge, so the check stays.
		['/api/v1/auth/feed', { Authorization: 'Basic !!!' }, false],
		['/api/v1/auth/feed', { Authorization: 'Basic bm8tY29sb24=' }, false],
		['/api/v1/auth/feed', { Cookie: 'SID=x', Origin: 'https://evil.test' }, false],
		['/api/v1/auth/feed', { Cookie: 'SID=x', 'Sec-Fetch-Site': 'same-origin' }, false],
		['/api/v1/auth/feed', {}, false],
		['/login', {}, true],
		['/login', { Origin: 'https://evil.test' }, false],
		['/authorize_token', { Authorization: 'Bearer x' }, false],
		['/signin', {}, false],
	])('CSRF exemption for %s with %j', (path, headers, expected) => {
		const request = new Request(`https://local.test${path}`, { method: 'POST', headers })
		expect(csrfExempt(request, path)).toBe(expected)
	})

	it('consent POST keeps CSRF enforcement without browser origin headers', () => {
		const request = new Request('https://local.test/authorize_token', { method: 'POST' })
		expect([
			csrfExempt(request, '/authorize_token'),
			checkCsrf(request, 'https://local.test')?.status,
		]).toEqual([false, 403])
	})
})
