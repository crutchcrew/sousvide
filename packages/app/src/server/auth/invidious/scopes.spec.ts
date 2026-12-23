import { describe, expect, it } from 'bun:test'

import { parseScopes, scopeCoversExport, scopeIncludesScope } from './scopes'

describe('scopes', () => {
	/* Upstream spec/invidious/helpers_spec.cr exercises signing, not scope inclusion.
	 * These cases port every branch of helpers/tokens.cr scope_includes_scope. */
	it.each([
		[':*', 'GET:feed', true],
		[':feed', 'POST:feed', true],
		[':feed', 'GET:feeds', false],
		[':subscriptions*', 'DELETE:subscriptions/UCabc', true],
		[':subscriptions/*', 'GET:subscriptions', false],
		[':subscriptions/*', 'GET:subscriptions/UCabc', true],
		['GET:feed', 'POST:feed', false],
		['GET;POST:feed', 'POST;GET:feed', true],
		['GET:feed', 'GET;POST:feed', false],
		['get;POST:Feed', 'GET:FEED', true],
		[';GET;;:feed', 'GET:feed', true],
		[':*', 'TRACE:feed', false],
		[':*', 'OPTIONS:feed', true],
		[':*', 'HEAD:feed', true],
		[':*', 'PUT:feed', true],
		[':*', 'PATCH:feed', true],
		[':feed*', 'GET:other', false],
		[':feed', ':feed', false],
		['GET:feed', 'GET;GET:feed', false],
	])('%s includes %s: %s', (scope, subset, expected) => {
		expect(scopeIncludesScope(scope, subset)).toBe(expected)
	})

	it.each([
		['GET:export/invidious', true],
		['get:Export/Invidious', true],
		[':export/invidious', true],
		['GET:export/*', true],
		['GET:export/inv*', true],
		[':*', false],
		['GET:*', false],
		['GET:e*', false],
		['GET:export*', false],
		['GET:export/opml', false],
		['POST:export/*', false],
	])('%s covers the Invidious export: %s', (scope, expected) => {
		expect(scopeCoversExport(scope, 'GET:export/invidious')).toBe(expected)
	})

	it('scope inputs are bounded and validated', () => {
		expect(parseScopes(':feed,:subscriptions*')).toEqual([':feed', ':subscriptions*'])

		for (const invalid of [
			'',
			':',
			'GET:Feed',
			':a.b',
			':feed,',
			Array.from({ length: 21 }, () => ':feed').join(','),
		]) {
			expect(() => parseScopes(invalid)).toThrow()
		}
	})
})
