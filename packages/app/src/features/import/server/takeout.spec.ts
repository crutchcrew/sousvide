import { describe, expect, it } from 'bun:test'

import { parseCsv } from './csv'
import {
	parsePlaylist,
	parseSubscriptions,
	parseWatchHistory,
	playlistTitle,
	TakeoutFormatError,
} from './takeout'

const CHANNEL = 'UCBJycsmduvYEL83R_U4JriQ'

function stream(text: string): ReadableStream<Uint8Array> {
	return new Blob([text]).stream()
}

async function rejection(text: string): Promise<Error | null> {
	try {
		await parseWatchHistory(stream(text))

		return null
	} catch (error) {
		return error instanceof Error ? error : null
	}
}

describe('Takeout import', () => {
	describe('parseCsv', () => {
		it('handles quotes, escaped quotes, embedded newlines, BOM and CRLF', () => {
			const csv = '﻿a,b\r\n"x, y","say ""hi"""\r\n"multi\nline",z\r\n\r\n'
			expect(parseCsv(csv)).toEqual([
				['a', 'b'],
				['x, y', 'say "hi"'],
				['multi\nline', 'z'],
			])
		})

		it('keeps the last row without a trailing newline and empty cells', () => {
			expect(parseCsv('a,b\n,')).toEqual([
				['a', 'b'],
				['', ''],
			])
		})
	})

	describe('parseSubscriptions', () => {
		it('reads channel ids and titles, skipping malformed rows', () => {
			const csv = [
				'Channel ID,Channel URL,Channel title',
				`${CHANNEL},http://www.youtube.com/channel/${CHANNEL},"Marques, Brownlee"`,
				'not-a-channel,http://www.youtube.com/channel/x,Broken',
			].join('\n')

			expect(parseSubscriptions(csv)).toEqual({
				items: [{ channelId: CHANNEL, title: 'Marques, Brownlee' }],
				skipped: 1,
			})
		})

		it('rejects other files, even without rows', () => {
			expect(() => parseSubscriptions('Video ID,Timestamp\nabc,def')).toThrow(TakeoutFormatError)
			expect(() => parseSubscriptions('[{"header":"YouTube"}]')).toThrow(TakeoutFormatError)
			expect(() => parseSubscriptions('')).toThrow(TakeoutFormatError)
		})

		it('header-only file imports nothing', () => {
			expect(parseSubscriptions('Channel ID,Channel URL,Channel title\n')).toEqual({
				items: [],
				skipped: 0,
			})
		})
	})

	describe('playlistTitle', () => {
		it.each([
			['Watch later-videos.csv', 'Watch later'],
			['Watch later videos.csv', 'Watch later'],
			['playlists/Best videos-videos.csv', 'Best videos'],
			['Music.csv', 'Music'],
		])('%s', (name, title) => {
			expect(playlistTitle(name)).toBe(title)
		})
	})

	describe('parsePlaylist', () => {
		const csv = [
			'Video ID,Playlist video creation timestamp',
			'dQw4w9WgXcQ,2023-05-01T10:00:00+00:00',
			'dQw4w9WgXcQ,2023-06-01T10:00:00+00:00',
			'9bZkp7q19f0,not a date',
			'short,2023-05-01T10:00:00+00:00',
		].join('\n')

		it('dedupes videos, falls back to import time for bad dates, skips bad ids', () => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			const parsed = parsePlaylist('Watch later-videos.csv', csv, 42)!
			expect(parsed.playlist).toEqual({
				title: 'Watch later',
				kind: 'watch_later',
				videos: [
					{ videoId: 'dQw4w9WgXcQ', addedAt: Date.parse('2023-06-01T10:00:00+00:00') },
					{ videoId: '9bZkp7q19f0', addedAt: 42 },
				],
			})
			expect(parsed.skipped).toBe(2)
		})

		it('liked videos map to the built-in playlist', () => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(parsePlaylist('Liked videos-videos.csv', csv)!.playlist.kind).toBe('liked')
		})

		it('user playlists have no kind', () => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(parsePlaylist('Road trip-videos.csv', csv)!.playlist.kind).toBeNull()
		})

		it('the playlists index is ignored, other files rejected', () => {
			expect(
				parsePlaylist('playlists.csv', 'Playlist ID,Playlist title (original)\nPL1,Mix'),
			).toBeNull()
			expect(() => parsePlaylist('x.csv', 'a,b\n1,2')).toThrow(TakeoutFormatError)
		})
	})

	describe('parseWatchHistory', () => {
		// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping, anti-slop/no-object-parameters
		const entry = (overrides: object) => ({
			header: 'YouTube',
			title: 'Watched Never Gonna Give You Up',
			titleUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			subtitles: [{ name: 'Rick Astley', url: `https://www.youtube.com/channel/${CHANNEL}` }],
			time: '2024-03-01T12:00:00.000Z',
			...overrides,
		})

		it('keeps YouTube watches only', async () => {
			const json = JSON.stringify([
				entry({}),
				entry({ header: 'YouTube Music' }),
				entry({ title: 'Viewed ad', titleUrl: undefined }),
				entry({ title: 'Watched a video that has been removed', titleUrl: undefined }),
				entry({ titleUrl: 'https://www.youtube.com/watch?v=short' }),
				entry({ time: 'garbage' }),
				entry({
					title: 'Watched Untethered',
					subtitles: undefined,
					titleUrl: 'https://www.youtube.com/watch?v=9bZkp7q19f0',
				}),
			])

			const { items, skipped } = await parseWatchHistory(stream(json))
			expect(skipped).toBe(5)
			expect(items).toEqual([
				{
					videoId: 'dQw4w9WgXcQ',
					watchedAt: Date.parse('2024-03-01T12:00:00.000Z'),
					title: 'Never Gonna Give You Up',
					channelId: CHANNEL,
					channelTitle: 'Rick Astley',
				},
				{
					videoId: '9bZkp7q19f0',
					watchedAt: Date.parse('2024-03-01T12:00:00.000Z'),
					title: 'Untethered',
					channelId: null,
					channelTitle: null,
				},
			])
		})

		it('stops reading a long history when a timer aborts it, not only when it ends', async () => {
			const controller = new AbortController()

			const row = JSON.stringify({
				header: 'YouTube',
				title: 't',
				titleUrl: 'https://www.youtube.com/watch?v=abcdefghijA',
				time: '2026-10-01T10:00:00.000Z',
			})

			const chunk = new TextEncoder().encode(`${row},`.repeat(1000))
			const chunks = 700
			let sent = 0

			// An in-memory stream: reading it never waits on I/O, so only the parser can let a timer run.
			const arriving = new ReadableStream<Uint8Array>({
				pull(output) {
					output.enqueue(sent === 0 ? new TextEncoder().encode(`[${row},`) : chunk)
					sent += 1

					if (sent === chunks) {
						output.enqueue(new TextEncoder().encode(`${row}]`))
						output.close()
					}
				},
			})

			setTimeout(() => {
				controller.abort()
			}, 20)

			let rejected: Error | null = null

			try {
				await parseWatchHistory(arriving, controller.signal)
			} catch (error) {
				rejected = error instanceof Error ? error : null
			}

			expect(rejected).toHaveProperty('name', 'AbortError')
			expect(sent).toBeLessThan(chunks)
		})

		it('rejects empty top-level array elements', async () => {
			expect(await parseWatchHistory(stream('[]'))).toEqual({ items: [], skipped: 0 })

			const errors = await Promise.all([rejection('[,]'), rejection('[1,,2]'), rejection('[1,]')])
			expect(errors.every((error) => error instanceof TakeoutFormatError)).toBe(true)
		})

		it('videos titled with their own URL (deleted or private since) get no title', async () => {
			const url = 'https://www.youtube.com/watch?v=9bZkp7q19f0'

			const json = JSON.stringify([
				entry({ title: `Watched ${url}`, titleUrl: url, subtitles: undefined }),
			])

			const { items } = await parseWatchHistory(stream(json))
			expect(items[0].title).toBeNull()
		})

		it('keeps an entry whose channel data is malformed, without a channel', async () => {
			const json = JSON.stringify([entry({ subtitles: 'not a list' })])

			const { items, skipped } = await parseWatchHistory(stream(json))

			expect(skipped).toBe(0)
			expect(items).toMatchObject([{ channelId: null, channelTitle: null }])
		})

		it('rejects HTML exports and non-lists', async () => {
			const errors = await Promise.all([
				rejection('<html></html>'),
				rejection('{}'),
				rejection('[{"a":'),
			])

			for (const error of errors) {
				expect(error).toBeInstanceOf(TakeoutFormatError)
			}
		})

		it('reads entries split across chunks, with strings holding brackets, quotes and non-ASCII', async () => {
			const title = String.raw`Watched ] } [ { "quoted" \ é 😀`

			const json = JSON.stringify([
				entry({ title }),
				entry({ titleUrl: 'https://www.youtube.com/watch?v=9bZkp7q19f0' }),
			])

			const bytes = new TextEncoder().encode(json)

			const chunked = new ReadableStream<Uint8Array>({
				start(controller) {
					for (let i = 0; i < bytes.length; i += 7) {
						controller.enqueue(bytes.slice(i, i + 7))
					}

					controller.close()
				},
			})

			const { items, skipped } = await parseWatchHistory(chunked)
			expect(skipped).toBe(0)
			expect(items.map((item) => item.videoId)).toEqual(['dQw4w9WgXcQ', '9bZkp7q19f0'])
			expect(items.at(0)?.title).toBe(title.replace('Watched ', ''))
		})
	})
})
