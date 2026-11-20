import { describe, expect, it } from 'bun:test'

import { Sidebar } from './sidebar.state'

function url(path: string) {
	const { pathname, search } = new URL(path, 'https://example.test')

	return { pathname, search }
}

describe('Sidebar.isCurrent', () => {
	it('is current on the exact path', () => {
		expect(Sidebar.isCurrent('/feed/live', url('/feed/live'))).toBe(true)
	})

	it('matches a link with a query only when the URL carries that query', () => {
		expect(Sidebar.isCurrent('/playlist?list=WL', url('/playlist?list=WL'))).toBe(true)
		expect(Sidebar.isCurrent('/playlist?list=WL', url('/playlist?list=LL'))).toBe(false)
		expect(Sidebar.isCurrent('/playlist?list=WL', url('/playlist'))).toBe(false)
	})

	it('stays current when the URL only adds query parameters to a bare path', () => {
		expect(Sidebar.isCurrent('/feed/subscriptions', url('/feed/subscriptions?page=2'))).toBe(true)
	})

	it.each([
		['/feed/subscriptions', '/feed/subscriptions/x'],
		['/@alice', '/@alice/videos'],
	])('stays current for %s on the sub-path %s', (href, path) => {
		expect(Sidebar.isCurrent(href, url(path))).toBe(true)
	})

	it('does not treat the home link as current on other pages', () => {
		expect(Sidebar.isCurrent('/', url('/feed/live'))).toBe(false)
		expect(Sidebar.isCurrent('/', url('/'))).toBe(true)
	})

	it('does not match a prefix that is not a whole path segment', () => {
		expect(Sidebar.isCurrent('/feed/live', url('/feed/livestream'))).toBe(false)
	})

	it('is never current without an href', () => {
		expect(Sidebar.isCurrent(null, url('/feed/live'))).toBe(false)
	})
})
