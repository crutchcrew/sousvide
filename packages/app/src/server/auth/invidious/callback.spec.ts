import { describe, expect, it } from 'bun:test'

import { callbackDestination, validateCallback } from './callback'
import { consentParameters } from './consent'

describe('callback', () => {
	it.each([
		'https://app.test/callback?existing=1',
		'http://localhost:1234/cb',
		'http://127.0.0.1/cb',
		'http://[::1]/cb',
		'clipious://authorize',
		'materialious:token',
	])('permits callback %s', (value) => {
		expect(validateCallback(value)?.href).toBe(new URL(value).href)
	})

	it.each([
		// oxlint-disable-next-line eslint/no-script-url -- Regression input must be rejected.
		'javascript:alert(1)',
		'data:text/html,x',
		'vbscript:msgbox(1)',
		'file:///etc/passwd',
		'blob:https://app.test/x',
		'about:blank',
		'mailto:someone@app.test',
		'intent://app.test/#Intent;scheme=https;end',
		'http://app.test',
		'//app.test',
		'nonsense',
	])('rejects callback %s', (value) => {
		expect(() => validateCallback(value)).toThrow()
	})

	it('callback tokens preserve existing query and consent validates expiry', () => {
		const callback = validateCallback('https://app.test/cb?existing=1')
		expect(callbackDestination(callback, 'svt_abc', 'alice')).toBe(
			'https://app.test/cb?existing=1&token=svt_abc&username=alice',
		)
		expect(
			consentParameters(new URL('https://local.test/authorize_token?scopes=:feed&expire=60'), 1000),
		).toMatchObject({ scopes: [':feed'], expiresAt: new Date(61_000) })
		expect(() =>
			consentParameters(new URL('https://local.test/authorize_token?scopes=:feed&expire=-1')),
		).toThrow()
	})
})
