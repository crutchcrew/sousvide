import { describe, expect, it } from 'bun:test'

import { parseExport } from './detect'

function encode(value: string): Uint8Array {
	return new TextEncoder().encode(value)
}

describe('detectFormat', () => {
	it('sniffs JSON, NDJSON and XML content', async () => {
		const id = `UC${'a'.repeat(22)}`

		for (const [content, format] of [
			[JSON.stringify({ subscriptions: [id] }), 'Invidious'],
			[JSON.stringify({ app_version: '1', subscriptions: [] }), 'NewPipe'],
			[JSON.stringify({ name: 'All Channels', subscriptions: [] }), 'FreeTube'],
			[`${JSON.stringify({ subscriptions: [{ id }] })}\ninvalid row`, 'FreeTube'],
			[JSON.stringify({ playlistName: 'Music', videos: [] }), 'FreeTube'],
			[JSON.stringify({ videoId: 'abcdefghijk', timeWatched: 10 }), 'FreeTube'],
			['<?xml version="1.0"?><opml><body/></opml>', 'OPML'],
		] satisfies [string, string][]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- each fixture checks a different format
			const result = await parseExport(encode(content))
			expect(result.format).toBe(format)
		}
	})

	it('counts malformed NDJSON rows and rejects unknown content clearly', async () => {
		const result = await parseExport(encode('{"videoId":"abcdefghijk","timeWatched":100}\ninvalid'))
		expect(result.history.skipped).toBe(1)

		for (const content of ['hello', '{}', '[]', '<rss/>']) {
			// oxlint-disable-next-line eslint/no-await-in-loop
			expect(await parseExport(encode(content)).catch((error) => error)).toHaveProperty(
				'message',
				expect.stringContaining('Supported formats'),
			)
		}
	})
})
