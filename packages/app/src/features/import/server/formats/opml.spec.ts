import { describe, expect, it } from 'bun:test'

import { TakeoutFormatError } from '../takeout'
import { parseOpml } from './opml'

describe('OPML import', () => {
	it('imports nested outlines, validates channels and decodes labels', () => {
		const id = `UC${'a'.repeat(22)}`

		const result = parseOpml(
			`<opml version="2.0"><body><outline text="Folder"><outline text="A &amp; B" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${id}"/><outline xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=bad"/></outline></body></opml>`,
		)

		expect(result.subscriptions).toEqual({ items: [{ channelId: id, title: 'A & B' }], skipped: 1 })
	})

	it('rejects malformed XML, other roots and entity declarations', () => {
		for (const xml of [
			'<opml><body>',
			'<rss/>',
			'<!DOCTYPE opml [<!ENTITY x "unsafe">]><opml><body/></opml>',
		]) {
			expect(() => parseOpml(xml)).toThrow()
		}
	})

	it('deeply nested outlines fail with a format error', () => {
		const xml = `<opml><body>${'<outline>'.repeat(10_000)}${'</outline>'.repeat(10_000)}</body></opml>`
		expect(() => parseOpml(xml)).toThrow(TakeoutFormatError)
	})
})
