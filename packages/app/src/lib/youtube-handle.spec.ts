import { describe, expect, it } from 'bun:test'

import { handleFromUrl } from './youtube-handle'

describe('handleFromUrl', () => {
	it.each([
		['https://www.youtube.com/@chef', 'chef'],
		['https://www.youtube.com/@%C5%9Eafak%C3%96zk%C4%B1r', 'ŞafakÖzkır'],
		['https://www.youtube.com/@chef/videos?view=0', 'chef'],
	])('reads the handle from %s', (url, handle) => {
		expect(handleFromUrl(url)).toBe(handle)
	})

	it('keeps a malformed escape as YouTube sent it', () => {
		expect(handleFromUrl('https://www.youtube.com/@bad%E0%A4%A')).toBe('bad%E0%A4%A')
	})

	it.each([['https://www.youtube.com/channel/UCchef0000000000000000'], [undefined]])(
		'answers null without a handle link (%s)',
		(url) => {
			expect(handleFromUrl(url)).toBeNull()
		},
	)
})
